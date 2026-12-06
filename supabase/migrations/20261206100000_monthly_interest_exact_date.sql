-- Schedule newly disbursed monthly simple interest loans (monthly_remaining_v1)
-- from their exact disbursement calendar date:
-- e.g., disbursed Dec 4 -> first due Jan 4, then Feb 4, Mar 4, ...
-- Days 29..31 clamp cleanly to the end of shorter months without losing the
-- original disbursement day anchor on later 30/31-day months.
-- Existing legacy month-end loans continue advancing via following_month_end.

begin;

create or replace function finance_private.next_monthly_due_on(
  p_disbursed_on date,
  p_first_due_on date,
  p_current_due_on date
) returns date language plpgsql immutable set search_path = '' as $$
declare
  v_months_elapsed int;
  v_exact_expected date;
begin
  v_months_elapsed :=
    (extract(year from p_current_due_on)::int - extract(year from p_disbursed_on)::int) * 12
    + (extract(month from p_current_due_on)::int - extract(month from p_disbursed_on)::int);
  v_exact_expected := (p_disbursed_on + make_interval(months => greatest(1, v_months_elapsed)))::date;

  if p_first_due_on = (p_disbursed_on + make_interval(months => 1))::date
    and (p_current_due_on = p_first_due_on or p_current_due_on = v_exact_expected) then
    return (p_disbursed_on + make_interval(months => greatest(1, v_months_elapsed) + 1))::date;
  end if;

  return finance_private.following_month_end(p_current_due_on);
end $$;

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

  b := finance_private.balance(l.id);
  principal := (b->>'principal')::numeric;
  if principal <= 0 then
    return;
  end if;

  while l.next_due_on <= finance_private.business_date() loop
    count_periods := count_periods + 1;
    if count_periods > 1200 then
      raise exception 'Loan requires reviewed historical import';
    end if;
    b := finance_private.balance(l.id);
    principal := (b->>'principal')::numeric;
    if principal <= 0 then
      exit;
    end if;
    charge := round(principal * l.monthly_rate / 100, 2);
    insert into public.finance_interest_charges(loan_id, due_on, principal_basis, rate, amount)
    values (l.id, l.next_due_on, principal, l.monthly_rate, charge)
    on conflict (loan_id, due_on) do nothing;
    l.next_due_on := finance_private.next_monthly_due_on(l.disbursed_on, l.first_due_on, l.next_due_on);
  end loop;

  if count_periods > 0 then
    update public.finance_loans set next_due_on = l.next_due_on where id = l.id;
  end if;
end $$;

create or replace function public.finance_create_loan(
  p_client uuid,
  p_amount numeric,
  p_rate numeric,
  p_date date,
  p_terms_approved boolean
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  result uuid;
  due date;
begin
  perform finance_private.assert_owner();
  if p_terms_approved is distinct from true then
    raise exception 'Explicit approval of monthly_remaining_v1 terms required';
  end if;
  if p_date is null or p_date > finance_private.business_date() or p_date < finance_private.business_date() - interval '50 years' then
    raise exception 'Invalid loan date';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) or p_rate is null or p_rate <> round(p_rate, 4) then
    raise exception 'Invalid amount/rate precision';
  end if;
  if not exists(select 1 from public.finance_clients where id = p_client and active) then
    raise exception 'Active client required';
  end if;

  due := (p_date + make_interval(months => 1))::date;

  insert into public.finance_loans(
    client_id,
    original_principal,
    monthly_rate,
    disbursed_on,
    first_due_on,
    next_due_on,
    terms_code,
    terms_approved_at,
    terms_approved_by
  )
  values (
    p_client,
    p_amount,
    p_rate,
    p_date,
    due,
    due,
    'monthly_remaining_v1',
    now(),
    auth.uid()
  )
  returning id into result;

  insert into public.finance_audit_events(actor, action, entity_id)
  values (auth.uid(), 'loan.created', result);

  perform finance_private.post_due(result);
  return result;
end $$;

revoke all on function finance_private.next_monthly_due_on(date, date, date) from public, anon, authenticated;
grant execute on function finance_private.next_monthly_due_on(date, date, date) to service_role;

revoke all on function finance_private.post_due(uuid) from public, anon, authenticated;
grant execute on function finance_private.post_due(uuid) to service_role;

revoke all on function public.finance_create_loan(uuid, numeric, numeric, date, boolean) from public, anon;
grant execute on function public.finance_create_loan(uuid, numeric, numeric, date, boolean) to authenticated;

commit;
