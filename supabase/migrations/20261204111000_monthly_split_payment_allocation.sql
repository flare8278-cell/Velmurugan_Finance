-- Support separate Interest and Capital payment entry for monthly simple interest
-- loans (`monthly_remaining_v1`) so the financer can allocate received funds to
-- Interest, Capital, or both based on what is due.

begin;

-- 1. Ensure monthly_remaining_v1 balance clamps unpaid interest at >= 0 and
--    exposes any pre-posting advance interest without deducting from principal.
create or replace function finance_private.balance(p_loan uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select case
    when l.terms_code in ('installment_reducing_v1', 'installment_flat_v1', 'installment_flat_v2') then (
      select jsonb_build_object(
        'principal', coalesce(sum(i.principal_due - i.principal_paid), 0),
        'interest', coalesce(sum(case when i.due_on <= finance_private.business_date() then i.interest_due - i.interest_paid else 0 end), 0),
        'total', coalesce(sum(i.principal_due - i.principal_paid), 0)
          + coalesce(sum(case when i.due_on <= finance_private.business_date() then i.interest_due - i.interest_paid else 0 end), 0),
        'scheduled_interest', coalesce(sum(i.interest_due - i.interest_paid), 0),
        'max_payment', coalesce(sum((i.principal_due - i.principal_paid) + (i.interest_due - i.interest_paid)), 0),
        'due_principal', coalesce(sum(case when i.due_on <= finance_private.business_date() then i.principal_due - i.principal_paid else 0 end), 0),
        'due_total', coalesce(sum(case when i.due_on <= finance_private.business_date() then (i.principal_due - i.principal_paid) + (i.interest_due - i.interest_paid) else 0 end), 0),
        'overdue_count', coalesce(count(*) filter (where i.due_on < finance_private.business_date() and (i.principal_paid < i.principal_due or i.interest_paid < i.interest_due)), 0),
        'due_today_count', coalesce(count(*) filter (where i.due_on = finance_private.business_date() and (i.principal_paid < i.principal_due or i.interest_paid < i.interest_due)), 0)
      )
      from public.finance_loan_installments i
      where i.loan_id = l.id
    )
    else (
      select jsonb_build_object(
        'principal', l.original_principal - coalesce(p.capital, 0),
        'interest', greatest(0::numeric, coalesce(c.charges, 0) - coalesce(p.interest, 0)),
        'total', (l.original_principal - coalesce(p.capital, 0))
          + greatest(0::numeric, coalesce(c.charges, 0) - coalesce(p.interest, 0)),
        'scheduled_interest', greatest(0::numeric, coalesce(c.charges, 0) - coalesce(p.interest, 0)),
        'max_payment', (l.original_principal - coalesce(p.capital, 0))
          + greatest(0::numeric, coalesce(c.charges, 0) - coalesce(p.interest, 0)),
        'advance_interest', greatest(0::numeric, coalesce(p.interest, 0) - coalesce(c.charges, 0))
      )
      from (
        select sum(principal_paid) capital, sum(interest_paid) interest
        from public.finance_payments
        where loan_id = l.id
      ) p
      cross join (
        select sum(amount) charges
        from public.finance_interest_charges
        where loan_id = l.id
      ) c
    )
  end
  from public.finance_loans l
  where l.id = p_loan;
$$;

-- 2. Record explicit Interest and Capital amounts on monthly simple interest loans
--    while keeping installment schedules strictly chronological via `finance_record_payment`.
create or replace function finance_private.finance_record_monthly_split_payment(
  p_request uuid,
  p_loan uuid,
  p_interest_paid numeric,
  p_principal_paid numeric,
  p_date date,
  p_method text,
  p_reference text default ''
) returns public.finance_payments language plpgsql security definer set search_path = '' as $$
declare
  previous public.finance_payments;
  result public.finance_payments;
  l public.finance_loans;
  b jsonb;
  v_amount numeric;
  v_ref text := coalesce(p_reference, '');
begin
  perform finance_private.assert_owner();
  if p_request is null then
    raise exception 'Request ID required';
  end if;
  if p_interest_paid is null or p_interest_paid < 0 or p_interest_paid <> round(p_interest_paid, 2) or p_interest_paid > 100000000 then
    raise exception 'Interest amount must be between 0 and 100000000 with at most two decimals';
  end if;
  if p_principal_paid is null or p_principal_paid < 0 or p_principal_paid <> round(p_principal_paid, 2) or p_principal_paid > 100000000 then
    raise exception 'Capital amount must be between 0 and 100000000 with at most two decimals';
  end if;

  v_amount := p_interest_paid + p_principal_paid;
  if v_amount <= 0 or v_amount > 100000000 then
    raise exception 'Enter a positive payment amount in Interest, Capital, or both';
  end if;
  if p_method is null or p_method not in ('cash', 'bank', 'upi', 'other') then
    raise exception 'Select a valid payment method';
  end if;
  if p_date is distinct from finance_private.business_date() then
    raise exception 'Only current business-date payments supported';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_request::text, 0));
  select * into previous from public.finance_payments where request_id = p_request;
  if found then
    if previous.loan_id is distinct from p_loan
      or previous.amount is distinct from v_amount
      or previous.interest_paid is distinct from p_interest_paid
      or previous.principal_paid is distinct from p_principal_paid
      or previous.paid_on is distinct from p_date
      or previous.method is distinct from p_method
      or previous.reference is distinct from v_ref then
      raise exception 'Request ID payload mismatch';
    end if;
    return previous;
  end if;

  select * into l from public.finance_loans where id = p_loan for update;
  if not found then
    raise exception 'Loan not found';
  end if;
  if l.terms_code <> 'monthly_remaining_v1' then
    raise exception 'Separate Interest and Capital entry is only available for monthly simple interest loans';
  end if;

  perform finance_private.post_due(p_loan);
  b := finance_private.balance(p_loan);
  if p_principal_paid > (b->>'principal')::numeric then
    raise exception 'Capital payment exceeds remaining principal';
  end if;

  insert into public.finance_payments(
    request_id,
    loan_id,
    amount,
    interest_paid,
    principal_paid,
    paid_on,
    method,
    reference,
    actor
  )
  values (
    p_request,
    p_loan,
    v_amount,
    p_interest_paid,
    p_principal_paid,
    p_date,
    p_method,
    v_ref,
    auth.uid()
  )
  returning * into result;

  insert into public.finance_audit_events(actor, action, entity_id, details)
  values (
    auth.uid(),
    'payment.recorded',
    result.id,
    jsonb_build_object(
      'request_id', p_request,
      'loan_id', p_loan,
      'terms_code', l.terms_code,
      'allocation_mode', 'manual_split',
      'interest_paid', p_interest_paid,
      'principal_paid', p_principal_paid
    )
  );

  return result;
end $$;

create or replace function public.finance_record_monthly_split_payment(
  p_request uuid,
  p_loan uuid,
  p_interest_paid numeric,
  p_principal_paid numeric,
  p_date date,
  p_method text,
  p_reference text default ''
) returns public.finance_payments language sql security invoker set search_path = '' as $$
  select finance_private.finance_record_monthly_split_payment($1, $2, $3, $4, $5, $6, $7);
$$;

revoke all on function finance_private.finance_record_monthly_split_payment(uuid, uuid, numeric, numeric, date, text, text) from public, anon;
grant execute on function finance_private.finance_record_monthly_split_payment(uuid, uuid, numeric, numeric, date, text, text) to authenticated;

revoke all on function public.finance_record_monthly_split_payment(uuid, uuid, numeric, numeric, date, text, text) from public, anon;
grant execute on function public.finance_record_monthly_split_payment(uuid, uuid, numeric, numeric, date, text, text) to authenticated;

notify pgrst, 'reload schema';

commit;
