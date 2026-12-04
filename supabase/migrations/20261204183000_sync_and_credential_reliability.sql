-- Improve data fetching & credential reset reliability:
-- 1. Avoid acquiring FOR UPDATE locks or issuing no-op updates in post_due / finance_get_workspace
--    when monthly loans do not yet have due interest to post.
-- 2. Upsert finance_vault_items on client password reset completion so a missing prior vault item
--    never leaves the client disabled.

begin;

create or replace function finance_private.post_due(p_loan uuid) returns void language plpgsql security definer set search_path = '' as $$
declare
  l public.finance_loans;
  b jsonb;
  principal numeric;
  charge numeric;
  count_periods int := 0;
begin
  select * into strict l from public.finance_loans where id = p_loan;
  if l.terms_code <> 'monthly_remaining_v1' or l.next_due_on > finance_private.business_date() then
    return;
  end if;

  select * into strict l from public.finance_loans where id = p_loan for update;
  if l.terms_code <> 'monthly_remaining_v1' or l.next_due_on > finance_private.business_date() then
    return;
  end if;

  while l.next_due_on <= finance_private.business_date() loop
    count_periods := count_periods + 1;
    if count_periods > 1200 then
      raise exception 'Loan requires reviewed historical import';
    end if;
    b := finance_private.balance(l.id);
    principal := (b->>'principal')::numeric;
    charge := round(principal * l.monthly_rate / 100, 2);
    insert into public.finance_interest_charges(loan_id, due_on, principal_basis, rate, amount)
    values (l.id, l.next_due_on, principal, l.monthly_rate, charge)
    on conflict (loan_id, due_on) do nothing;
    l.next_due_on := finance_private.following_month_end(l.next_due_on);
  end loop;

  if count_periods > 0 then
    update public.finance_loans set next_due_on = l.next_due_on where id = l.id;
  end if;
end $$;

create or replace function finance_private.finance_get_workspace() returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  result jsonb;
  posting_loan record;
  client_ids uuid[];
begin
  perform public.finance_session_info();
  select array_agg(id) into client_ids from public.finance_clients where finance_private.can_read_client(id);
  if cardinality(client_ids) > 1000 then
    raise exception 'Pagination required for this account size';
  end if;
  for posting_loan in
    select id
    from public.finance_loans
    where client_id = any(client_ids)
      and terms_code = 'monthly_remaining_v1'
      and next_due_on <= finance_private.business_date()
    order by id
  loop
    perform finance_private.post_due(posting_loan.id);
  end loop;
  select jsonb_build_object(
    'clients', coalesce((select jsonb_agg(to_jsonb(c) order by c.created_at desc) from public.finance_clients c where c.id = any(client_ids)), '[]'::jsonb),
    'loans', coalesce((select jsonb_agg(to_jsonb(x) || jsonb_build_object('balance', finance_private.balance(x.id)) order by x.created_at desc) from public.finance_loans x where x.client_id = any(client_ids)), '[]'::jsonb),
    'payments', coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at desc) from public.finance_payments x join public.finance_loans l on l.id = x.loan_id where l.client_id = any(client_ids)), '[]'::jsonb),
    'charges', coalesce((select jsonb_agg(to_jsonb(x) order by x.due_on desc) from public.finance_interest_charges x join public.finance_loans l on l.id = x.loan_id where l.client_id = any(client_ids)), '[]'::jsonb),
    'installments', coalesce((select jsonb_agg(to_jsonb(x) order by x.loan_id, x.installment_number) from public.finance_loan_installments x join public.finance_loans l on l.id = x.loan_id where l.client_id = any(client_ids)), '[]'::jsonb),
    'installment_allocations', coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at desc, x.installment_number asc) from public.finance_installment_allocations x join public.finance_loans l on l.id = x.loan_id where l.client_id = any(client_ids)), '[]'::jsonb),
    'queries', coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at desc) from public.finance_queries x where x.client_id = any(client_ids)), '[]'::jsonb),
    'messages', coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at) from public.finance_query_messages x join public.finance_queries q on q.id = x.query_id where q.client_id = any(client_ids)), '[]'::jsonb),
    'refreshed_at', now(),
    'business_date', finance_private.business_date()
  ) into result;
  return result;
end $$;

create or replace function finance_private.finance_service_finish_client_reset(p_owner uuid, p_session uuid, p_client uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  reset finance_private.credential_resets;
  u uuid;
begin
  if not finance_private.verified_owner(p_owner, p_session) then
    raise exception 'Verified owner required' using errcode = '42501';
  end if;
  select * into strict reset from finance_private.credential_resets where client_id = p_client for update;
  insert into public.finance_vault_items(client_id, envelope, updated_at)
  values (p_client, reset.envelope, clock_timestamp())
  on conflict (client_id) do update
    set envelope = excluded.envelope,
        updated_at = clock_timestamp();
  update public.finance_clients set active = reset.was_active where id = p_client returning auth_user_id into u;
  update public.finance_profiles set active = reset.was_active where user_id = u;
  delete from finance_private.credential_resets where client_id = p_client;
  insert into public.finance_audit_events(actor, action, entity_id) values (p_owner, 'client.password_reset', p_client);
end $$;

revoke all on function finance_private.post_due(uuid) from public, anon, authenticated;
grant execute on function finance_private.post_due(uuid) to service_role;

revoke all on function finance_private.finance_service_finish_client_reset(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function finance_private.finance_service_finish_client_reset(uuid, uuid, uuid) to service_role;
revoke all on function public.finance_service_finish_client_reset(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.finance_service_finish_client_reset(uuid, uuid, uuid) to service_role;

notify pgrst, 'reload schema';

commit;
