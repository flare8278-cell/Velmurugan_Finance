-- Allow owner to update capital (original_principal), monthly interest rate,
-- and loan date (disbursed_on) in the Change record modal via
-- public.finance_update_loan_record, while preserving
-- public.finance_update_loan_rate for backward compatibility.

begin;

create or replace function finance_private.update_loan_record(
  p_loan uuid,
  p_amount numeric,
  p_rate numeric,
  p_date date
) returns void language plpgsql security definer set search_path = '' as $$
declare
  v_loan public.finance_loans;
  v_biz_date date := finance_private.business_date();
  v_principal_paid_total numeric := 0;
  v_earliest_payment_date date := null;
  v_payment_count integer := 0;
  v_amount_changed boolean;
  v_rate_changed boolean;
  v_date_changed boolean;
  v_new_first_due date;
  v_next_due date;
  v_due date;
  v_paid_before numeric;
  v_principal_basis numeric;
  v_period_idx integer;
  v_total_installments integer;
begin
  perform finance_private.assert_owner();

  if p_loan is null then
    raise exception 'Loan ID required';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) or p_amount > 100000000 then
    raise exception 'Capital must be between 0.01 and 100000000 with at most two decimals';
  end if;
  if p_rate is null or p_rate < 0 or p_rate > 100 or p_rate <> round(p_rate, 4) then
    raise exception 'Monthly interest rate must be between 0 and 100%%';
  end if;
  if p_date is null or p_date > v_biz_date or p_date < v_biz_date - interval '50 years' then
    raise exception 'Invalid loan date';
  end if;

  select * into v_loan from public.finance_loans where id = p_loan for update;
  if not found then
    raise exception 'Loan not found';
  end if;
  if v_loan.cleared_archived_at is not null then
    raise exception 'Restore cleared loan from history before editing its record';
  end if;

  v_amount_changed := (p_amount is distinct from v_loan.original_principal);
  v_rate_changed := (p_rate is distinct from v_loan.monthly_rate);
  v_date_changed := (p_date is distinct from v_loan.disbursed_on);

  if not v_amount_changed and not v_rate_changed and not v_date_changed then
    return;
  end if;

  select
    count(*),
    coalesce(sum(principal_paid), 0),
    min(paid_on)
  into v_payment_count, v_principal_paid_total, v_earliest_payment_date
  from public.finance_payments
  where loan_id = p_loan;

  if p_amount < v_principal_paid_total then
    raise exception 'New capital cannot be less than capital already repaid (Rs. %)', v_principal_paid_total;
  end if;
  if v_earliest_payment_date is not null and p_date > v_earliest_payment_date then
    raise exception 'Loan date cannot be after an existing payment date (%)', v_earliest_payment_date;
  end if;

  if v_loan.terms_code = 'monthly_remaining_v1' then
    update public.finance_loans
    set original_principal = p_amount,
        monthly_rate = p_rate,
        disbursed_on = p_date
    where id = p_loan;

    if v_date_changed then
      delete from public.finance_interest_charges where loan_id = p_loan;
      v_new_first_due := (p_date + make_interval(months => 1))::date;
      v_next_due := v_new_first_due;

      for v_period_idx in 1..1200 loop
        v_due := (p_date + make_interval(months => v_period_idx))::date;
        if v_due > v_biz_date then
          v_next_due := v_due;
          exit;
        end if;

        select coalesce(sum(p.principal_paid), 0)
        into v_paid_before
        from public.finance_payments p
        where p.loan_id = p_loan
          and p.paid_on < v_due;

        v_principal_basis := greatest(0::numeric, p_amount - v_paid_before);
        if v_principal_basis <= 0 then
          v_next_due := v_due;
          exit;
        end if;

        insert into public.finance_interest_charges(
          loan_id,
          due_on,
          principal_basis,
          rate,
          amount
        )
        values (
          p_loan,
          v_due,
          v_principal_basis,
          p_rate,
          round(v_principal_basis * p_rate / 100, 2)
        )
        on conflict (loan_id, due_on) do nothing;

        v_next_due := (p_date + make_interval(months => v_period_idx + 1))::date;
      end loop;

      update public.finance_loans
      set first_due_on = v_new_first_due,
          next_due_on = v_next_due
      where id = p_loan;
    elsif v_amount_changed then
      perform finance_private.recalculate_monthly_charges_after(p_loan, p_date - 1);
      perform finance_private.post_due(p_loan);
    end if;
  elsif v_loan.terms_code in ('installment_flat_v2', 'installment_flat_v1', 'installment_reducing_v1') then
    if v_payment_count > 0 and (v_amount_changed or v_rate_changed) then
      raise exception 'Cannot change capital or interest rate after installment payments have been recorded; you can still update the loan date.';
    end if;
    if v_loan.terms_code <> 'installment_flat_v2' and (v_amount_changed or v_rate_changed) then
      raise exception 'Cannot change capital or interest rate on a legacy frozen installment loan; you can still update the loan date.';
    end if;

    if v_payment_count = 0 and v_loan.terms_code = 'installment_flat_v2' then
      v_total_installments := v_loan.installment_months * case when v_loan.installment_frequency = 'semimonthly' then 2 else 1 end;
      if round(p_amount * 100)::bigint < v_total_installments then
        raise exception 'Loan principal must be at least 0.01 per installment.';
      end if;

      delete from public.finance_loan_installments where loan_id = p_loan;
      v_new_first_due := case
        when v_loan.installment_frequency = 'semimonthly' then (p_date + 15)::date
        else (p_date + make_interval(months => 1))::date
      end;

      update public.finance_loans
      set original_principal = p_amount,
          monthly_rate = p_rate,
          disbursed_on = p_date,
          first_due_on = v_new_first_due,
          next_due_on = v_new_first_due
      where id = p_loan;

      perform finance_private.generate_monthly_rate_installment_schedule(
        p_loan,
        p_amount,
        p_rate,
        p_date,
        v_loan.installment_months,
        v_loan.installment_frequency
      );
    elsif v_date_changed then
      -- Two-pass update avoids mid-statement unique(loan_id, due_on) collisions
      -- when shifting multiple installment dates cleanly while preserving IDs and allocations.
      update public.finance_loan_installments
      set due_on = ('1900-01-01'::date + installment_number)
      where loan_id = p_loan;

      update public.finance_loan_installments
      set due_on = case
        when v_loan.terms_code = 'installment_flat_v2' and v_loan.installment_frequency = 'semimonthly'
          then (p_date + (installment_number * 15))::date
        else (p_date + make_interval(months => installment_number))::date
      end
      where loan_id = p_loan;

      select min(due_on)
      into v_new_first_due
      from public.finance_loan_installments
      where loan_id = p_loan;

      select coalesce(
        (
          select min(due_on)
          from public.finance_loan_installments
          where loan_id = p_loan
            and (principal_paid < principal_due or interest_paid < interest_due)
        ),
        (
          select max(due_on)
          from public.finance_loan_installments
          where loan_id = p_loan
        ),
        v_new_first_due
      ) into v_next_due;

      update public.finance_loans
      set disbursed_on = p_date,
          first_due_on = coalesce(v_new_first_due, p_date),
          next_due_on = coalesce(v_next_due, p_date)
      where id = p_loan;
    end if;
  else
    raise exception 'Unsupported loan terms code: %', v_loan.terms_code;
  end if;

  insert into public.finance_audit_events(actor, action, entity_id, details)
  values (
    auth.uid(),
    'loan.record_updated',
    p_loan,
    jsonb_build_object(
      'terms_code', v_loan.terms_code,
      'old_principal', v_loan.original_principal,
      'new_principal', p_amount,
      'old_rate', v_loan.monthly_rate,
      'new_rate', p_rate,
      'old_disbursed_on', v_loan.disbursed_on,
      'new_disbursed_on', p_date
    )
  );
end $$;

create or replace function public.finance_update_loan_record(
  p_loan uuid,
  p_amount numeric,
  p_rate numeric,
  p_date date
) returns void language sql security invoker set search_path = '' as $$
  select finance_private.update_loan_record($1, $2, $3, $4);
$$;

revoke all on function finance_private.update_loan_record(uuid, numeric, numeric, date) from public, anon;
grant execute on function finance_private.update_loan_record(uuid, numeric, numeric, date) to authenticated;

revoke all on function public.finance_update_loan_record(uuid, numeric, numeric, date) from public, anon;
grant execute on function public.finance_update_loan_record(uuid, numeric, numeric, date) to authenticated;

notify pgrst, 'reload schema';

commit;
