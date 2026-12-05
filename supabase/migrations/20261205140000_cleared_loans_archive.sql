-- Support moving cleared (Rs 0 outstanding) loans off active client dashboards
-- into a persistent "History of cleared loans" view in Settings, while keeping
-- payments, interest charges, and audit logs consistent and restorable.

begin;

alter table public.finance_loans
  add column if not exists cleared_archived_at timestamptz null,
  add column if not exists cleared_archived_by uuid null references auth.users(id);

create index if not exists finance_loans_cleared_archived
  on public.finance_loans(cleared_archived_at, client_id);

-- Skip cleared-archived loans in scheduled due posting and active workspace queries.
create or replace function finance_private.post_all_due() returns void language plpgsql security definer set search_path = '' as $$
declare l record;
begin
  for l in
    select id
    from public.finance_loans x
    where x.terms_code = 'monthly_remaining_v1'
      and x.cleared_archived_at is null
      and x.next_due_on <= finance_private.business_date()
      and ((finance_private.balance(x.id))->>'principal')::numeric > 0
    order by x.id
    limit 500
  loop
    perform finance_private.post_due(l.id);
  end loop;
  delete from finance_private.login_limits where window_start < now() - interval '2 days';
  delete from finance_private.email_challenges where expires_at < now() - interval '1 day';
end $$;

create or replace function finance_private.finance_get_workspace() returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  result jsonb;
  posting_loan record;
  client_ids uuid[];
  v_owner boolean := finance_private.is_owner();
begin
  perform public.finance_session_info();
  select array_agg(id) into client_ids from public.finance_clients where finance_private.can_read_client(id);
  if cardinality(client_ids) > 1000 then
    raise exception 'Pagination required for this account size';
  end if;
  for posting_loan in
    select id
    from public.finance_loans l
    where l.client_id = any(client_ids)
      and l.cleared_archived_at is null
      and l.terms_code = 'monthly_remaining_v1'
      and l.next_due_on <= finance_private.business_date()
      and ((finance_private.balance(l.id))->>'principal')::numeric > 0
    order by l.id
  loop
    perform finance_private.post_due(posting_loan.id);
  end loop;
  select jsonb_build_object(
    'clients', coalesce((select jsonb_agg(to_jsonb(c) order by c.created_at desc) from public.finance_clients c where c.id = any(client_ids)), '[]'::jsonb),
    'loans', coalesce((
      select jsonb_agg(to_jsonb(x) || jsonb_build_object('balance', finance_private.balance(x.id)) order by x.created_at desc)
      from public.finance_loans x
      where x.client_id = any(client_ids)
        and x.cleared_archived_at is null
    ), '[]'::jsonb),
    'payments', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.created_at desc)
      from public.finance_payments x
      join public.finance_loans l on l.id = x.loan_id
      where l.client_id = any(client_ids)
        and l.cleared_archived_at is null
    ), '[]'::jsonb),
    'charges', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.due_on desc)
      from public.finance_interest_charges x
      join public.finance_loans l on l.id = x.loan_id
      where l.client_id = any(client_ids)
        and l.cleared_archived_at is null
    ), '[]'::jsonb),
    'installments', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.loan_id, x.installment_number)
      from public.finance_loan_installments x
      join public.finance_loans l on l.id = x.loan_id
      where l.client_id = any(client_ids)
        and l.cleared_archived_at is null
    ), '[]'::jsonb),
    'installment_allocations', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.created_at desc, x.installment_number asc)
      from public.finance_installment_allocations x
      join public.finance_loans l on l.id = x.loan_id
      where l.client_id = any(client_ids)
        and l.cleared_archived_at is null
    ), '[]'::jsonb),
    'archived_loans', case
      when v_owner then coalesce((
        select jsonb_agg(
          jsonb_build_object(
            'id', x.id,
            'client_id', x.client_id,
            'customer_code', c.customer_code,
            'client_name', c.name,
            'client_phone', c.phone,
            'original_principal', x.original_principal,
            'monthly_rate', x.monthly_rate,
            'terms_code', x.terms_code,
            'installment_months', x.installment_months,
            'installment_frequency', x.installment_frequency,
            'disbursed_on', x.disbursed_on,
            'first_due_on', x.first_due_on,
            'next_due_on', x.next_due_on,
            'cleared_archived_at', x.cleared_archived_at,
            'interest_paid', coalesce(p.interest_paid, 0),
            'principal_paid', coalesce(p.principal_paid, 0),
            'total_repaid', coalesce(p.total_repaid, 0),
            'payments_count', coalesce(p.payments_count, 0),
            'last_paid_on', p.last_paid_on
          )
          order by x.cleared_archived_at desc
        )
        from public.finance_loans x
        join public.finance_clients c on c.id = x.client_id
        left join lateral (
          select
            sum(fp.interest_paid) as interest_paid,
            sum(fp.principal_paid) as principal_paid,
            sum(fp.amount) as total_repaid,
            count(*) as payments_count,
            max(fp.paid_on) as last_paid_on
          from public.finance_payments fp
          where fp.loan_id = x.id
        ) p on true
        where x.client_id = any(client_ids)
          and x.cleared_archived_at is not null
      ), '[]'::jsonb)
      else '[]'::jsonb
    end,
    'queries', coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at desc) from public.finance_queries x where x.client_id = any(client_ids)), '[]'::jsonb),
    'messages', coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at) from public.finance_query_messages x join public.finance_queries q on q.id = x.query_id where q.client_id = any(client_ids)), '[]'::jsonb),
    'refreshed_at', now(),
    'business_date', finance_private.business_date()
  ) into result;
  return result;
end $$;

-- Move a fully cleared loan (Rs 0 outstanding) from the active dashboard into Settings history.
create or replace function finance_private.archive_cleared_loan(
  p_loan uuid
) returns void language plpgsql security definer set search_path = '' as $$
declare
  l public.finance_loans;
  b jsonb;
begin
  perform finance_private.assert_owner();
  if p_loan is null then
    raise exception 'Loan ID required';
  end if;

  select * into l from public.finance_loans where id = p_loan for update;
  if not found then
    raise exception 'Loan not found';
  end if;

  if l.cleared_archived_at is not null then
    return;
  end if;

  perform finance_private.post_due(p_loan);
  b := finance_private.balance(p_loan);

  if (b->>'principal')::numeric > 0
    or (b->>'interest')::numeric > 0
    or (b->>'total')::numeric > 0
    or coalesce((b->>'max_payment')::numeric, 0) > 0 then
    raise exception 'Only cleared loans with zero outstanding balance can be deleted to cleared history';
  end if;

  update public.finance_loans
  set cleared_archived_at = now(),
      cleared_archived_by = auth.uid()
  where id = p_loan;

  insert into public.finance_audit_events(actor, action, entity_id, details)
  values (
    auth.uid(),
    'loan.cleared_archived',
    p_loan,
    jsonb_build_object(
      'client_id', l.client_id,
      'terms_code', l.terms_code,
      'original_principal', l.original_principal,
      'disbursed_on', l.disbursed_on
    )
  );
end $$;

create or replace function public.finance_archive_cleared_loan(
  p_loan uuid
) returns void language sql security invoker set search_path = '' as $$
  select finance_private.archive_cleared_loan($1);
$$;

create or replace function finance_private.restore_cleared_loan(
  p_loan uuid
) returns void language plpgsql security definer set search_path = '' as $$
declare
  l public.finance_loans;
begin
  perform finance_private.assert_owner();
  if p_loan is null then
    raise exception 'Loan ID required';
  end if;

  select * into l from public.finance_loans where id = p_loan for update;
  if not found then
    raise exception 'Loan not found';
  end if;

  if l.cleared_archived_at is null then
    return;
  end if;

  update public.finance_loans
  set cleared_archived_at = null,
      cleared_archived_by = null
  where id = p_loan;

  insert into public.finance_audit_events(actor, action, entity_id, details)
  values (
    auth.uid(),
    'loan.cleared_restored',
    p_loan,
    jsonb_build_object('client_id', l.client_id)
  );
end $$;

create or replace function public.finance_restore_cleared_loan(
  p_loan uuid
) returns void language sql security invoker set search_path = '' as $$
  select finance_private.restore_cleared_loan($1);
$$;

revoke all on function finance_private.post_all_due() from public, anon, authenticated;
grant execute on function finance_private.post_all_due() to service_role;

revoke all on function finance_private.archive_cleared_loan(uuid) from public, anon, authenticated;
grant execute on function finance_private.archive_cleared_loan(uuid) to authenticated;

revoke all on function public.finance_archive_cleared_loan(uuid) from public, anon;
grant execute on function public.finance_archive_cleared_loan(uuid) to authenticated;

revoke all on function finance_private.restore_cleared_loan(uuid) from public, anon, authenticated;
grant execute on function finance_private.restore_cleared_loan(uuid) to authenticated;

revoke all on function public.finance_restore_cleared_loan(uuid) from public, anon;
grant execute on function public.finance_restore_cleared_loan(uuid) to authenticated;

notify pgrst, 'reload schema';

commit;
