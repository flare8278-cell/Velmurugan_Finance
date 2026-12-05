-- Schedule installment_flat_v2 due dates directly from disbursement date:
-- - Monthly installments: exact calendar date each month (disbursed_on + k months, clamped to month end for days 29..31).
-- - Every 15 days (semimonthly): exact +15 days steps from disbursed_on (disbursed_on + 15*k days).
-- Monthly simple interest loans (monthly_remaining_v1) remain unchanged (following_month_end).

begin;

create or replace function finance_private.generate_monthly_rate_installment_schedule(
  p_loan uuid,
  p_amount numeric,
  p_monthly_rate numeric,
  p_disbursed_on date,
  p_months integer,
  p_frequency text
) returns void language plpgsql security definer set search_path = '' as $$
declare
  v_installments_per_month integer;
  v_total_installments integer;
  v_principal_paise bigint;
  v_rate_scaled bigint;
  v_total_interest_paise bigint;
  v_total_repayment bigint;
  v_target_payment bigint;
  v_ideal_interest bigint;
  v_remaining_principal bigint;
  v_remaining_interest bigint;
  v_idx integer;
  v_remaining_rows integer;
  v_max_principal bigint;
  v_interest_due bigint;
  v_principal_due bigint;
  v_due date;
begin
  if p_months is null or p_months < 1 or p_months > 360 then
    raise exception 'Enter a repayment term between 1 and 360 months.';
  end if;
  if p_frequency is null or p_frequency not in ('monthly', 'semimonthly') then
    raise exception 'Installment frequency must be monthly or semimonthly.';
  end if;
  v_installments_per_month := case when p_frequency = 'semimonthly' then 2 else 1 end;
  v_total_installments := p_months * v_installments_per_month;

  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) or p_amount > 100000000 then
    raise exception 'Invalid loan principal.';
  end if;
  v_principal_paise := round(p_amount * 100)::bigint;
  if v_principal_paise < v_total_installments then
    raise exception 'Loan principal must be at least 0.01 per installment.';
  end if;
  if p_monthly_rate is null or p_monthly_rate < 0 or p_monthly_rate > 100 or p_monthly_rate <> round(p_monthly_rate, 4) then
    raise exception 'Monthly interest rate must be between 0 and 100%%';
  end if;

  v_rate_scaled := round(p_monthly_rate * 10000)::bigint;
  -- Exact half-up division on arbitrary-precision numeric matching JS BigInt formula:
  -- (principalPaise * rateScaled * months * 2 + 1_000_000) / 2_000_000
  v_total_interest_paise := div(
    v_principal_paise::numeric * v_rate_scaled::numeric * p_months::numeric * 2 + 1000000,
    2000000
  )::bigint;
  v_total_repayment := v_principal_paise + v_total_interest_paise;
  v_target_payment := (2 * v_total_repayment + v_total_installments) / (2 * v_total_installments);
  v_ideal_interest := (2 * v_total_interest_paise + v_total_installments) / (2 * v_total_installments);

  v_remaining_principal := v_principal_paise;
  v_remaining_interest := v_total_interest_paise;

  for v_idx in 0..(v_total_installments - 1) loop
    v_remaining_rows := v_total_installments - v_idx - 1;
    if v_remaining_rows = 0 then
      v_principal_due := v_remaining_principal;
      v_interest_due := v_remaining_interest;
    else
      v_max_principal := v_remaining_principal - v_remaining_rows;
      v_interest_due := greatest(0::bigint, least(v_remaining_interest, v_ideal_interest));
      v_principal_due := greatest(1::bigint, least(v_max_principal, v_target_payment - v_interest_due));
    end if;

    v_remaining_principal := v_remaining_principal - v_principal_due;
    v_remaining_interest := v_remaining_interest - v_interest_due;

    if p_frequency = 'semimonthly' then
      v_due := (p_disbursed_on + ((v_idx + 1) * 15))::date;
    else
      v_due := (p_disbursed_on + make_interval(months => (v_idx + 1)))::date;
    end if;

    insert into public.finance_loan_installments(
      loan_id,
      installment_number,
      due_on,
      principal_due,
      interest_due,
      total_due,
      remaining_principal
    )
    values (
      p_loan,
      v_idx + 1,
      v_due,
      (v_principal_due::numeric / 100.0),
      (v_interest_due::numeric / 100.0),
      ((v_principal_due + v_interest_due)::numeric / 100.0),
      (v_remaining_principal::numeric / 100.0)
    );
  end loop;
end $$;

create or replace function finance_private.finance_create_installment_flat_v2_loan(
  p_client uuid,
  p_amount numeric,
  p_rate numeric,
  p_date date,
  p_months integer,
  p_frequency text,
  p_terms_approved boolean
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_result uuid;
  v_due date;
  v_total_installments integer;
begin
  perform finance_private.assert_owner();
  if p_terms_approved is distinct from true then
    raise exception 'Explicit approval of installment_flat_v2 terms required';
  end if;
  if p_date is null or p_date > finance_private.business_date() or p_date < finance_private.business_date() - interval '50 years' then
    raise exception 'Invalid loan date';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) or p_rate is null or p_rate <> round(p_rate, 4) then
    raise exception 'Invalid amount/rate precision';
  end if;
  if p_rate < 0 or p_rate > 100 then
    raise exception 'Monthly interest rate must be between 0 and 100%%';
  end if;
  if p_months is null or p_months < 1 or p_months > 360 then
    raise exception 'Enter a repayment term between 1 and 360 months.';
  end if;
  if p_frequency is null or p_frequency not in ('monthly', 'semimonthly') then
    raise exception 'Installment frequency must be monthly or semimonthly.';
  end if;
  v_total_installments := p_months * case when p_frequency = 'semimonthly' then 2 else 1 end;
  if round(p_amount * 100)::bigint < v_total_installments then
    raise exception 'Loan principal must be at least 0.01 per installment.';
  end if;
  if not exists (select 1 from public.finance_clients where id = p_client and active) then
    raise exception 'Active client required';
  end if;

  if p_frequency = 'semimonthly' then
    v_due := (p_date + 15)::date;
  else
    v_due := (p_date + make_interval(months => 1))::date;
  end if;

  insert into public.finance_loans(
    client_id,
    original_principal,
    monthly_rate,
    disbursed_on,
    first_due_on,
    next_due_on,
    terms_code,
    installment_months,
    installment_frequency,
    terms_approved_at,
    terms_approved_by
  )
  values (
    p_client,
    p_amount,
    p_rate,
    p_date,
    v_due,
    v_due,
    'installment_flat_v2',
    p_months,
    p_frequency,
    now(),
    auth.uid()
  )
  returning id into v_result;

  perform finance_private.generate_monthly_rate_installment_schedule(
    v_result, p_amount, p_rate, p_date, p_months, p_frequency
  );

  insert into public.finance_audit_events(actor, action, entity_id, details)
  values (
    auth.uid(),
    'loan.created',
    v_result,
    jsonb_build_object(
      'terms_code', 'installment_flat_v2',
      'installment_months', p_months,
      'installment_frequency', p_frequency
    )
  );

  return v_result;
end $$;

revoke all on function finance_private.generate_monthly_rate_installment_schedule(uuid,numeric,numeric,date,integer,text) from public, anon, authenticated;
grant execute on function finance_private.generate_monthly_rate_installment_schedule(uuid,numeric,numeric,date,integer,text) to service_role;

revoke all on function finance_private.finance_create_installment_flat_v2_loan(uuid,numeric,numeric,date,integer,text,boolean) from public, anon, authenticated;

notify pgrst, 'reload schema';

commit;
