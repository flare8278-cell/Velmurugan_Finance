-- Support recording past payments (disbursed_on <= p_date <= business_date) in
-- Get money (both monthly split payments and standard / installment payments),
-- while recalculating subsequent monthly_remaining_v1 interest charges if a
-- backdated payment reduces capital prior to already-posted month-end charges.

begin;

create or replace function finance_private.recalculate_monthly_charges_after(
  p_loan uuid,
  p_after_date date
) returns void language plpgsql security definer set search_path = '' as $$
declare
  v_loan public.finance_loans;
  v_charge_row public.finance_interest_charges;
  v_paid_before numeric;
  v_new_basis numeric;
  v_new_amount numeric;
begin
  select * into strict v_loan
  from public.finance_loans
  where id = p_loan
  for update;

  if v_loan.terms_code <> 'monthly_remaining_v1' then
    return;
  end if;

  for v_charge_row in
    select *
    from public.finance_interest_charges
    where loan_id = p_loan
      and due_on > p_after_date
    order by due_on asc
    for update
  loop
    select coalesce(sum(p.principal_paid), 0)
    into v_paid_before
    from public.finance_payments p
    where p.loan_id = p_loan
      and p.paid_on < v_charge_row.due_on;

    v_new_basis := greatest(0::numeric, v_loan.original_principal - v_paid_before);
    if v_new_basis <= 0 then
      delete from public.finance_interest_charges where id = v_charge_row.id;
    else
      v_new_amount := round(v_new_basis * v_charge_row.rate / 100, 2);
      update public.finance_interest_charges
      set principal_basis = v_new_basis,
          amount = v_new_amount
      where id = v_charge_row.id;
    end if;
  end loop;
end $$;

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
  v_biz_date date := finance_private.business_date();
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
  if p_date is null then
    raise exception 'Payment date required';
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

  if p_date > v_biz_date then
    raise exception 'Payment date cannot be in the future';
  end if;

  select * into l from public.finance_loans where id = p_loan for update;
  if not found then
    raise exception 'Loan not found';
  end if;
  if l.terms_code <> 'monthly_remaining_v1' then
    raise exception 'Separate Interest and Capital entry is only available for monthly simple interest loans';
  end if;
  if p_date < l.disbursed_on then
    raise exception 'Payment date cannot be before the loan disbursement date';
  end if;

  perform finance_private.post_due(p_loan);
  b := finance_private.balance(p_loan);
  if (b->>'principal')::numeric <= 0 and (b->>'interest')::numeric <= 0 then
    raise exception 'Loan is already settled';
  end if;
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

  if p_principal_paid > 0 and p_date < v_biz_date then
    perform finance_private.recalculate_monthly_charges_after(p_loan, p_date);
  end if;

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
      'principal_paid', p_principal_paid,
      'paid_on', p_date,
      'backdated', p_date < v_biz_date
    )
  );

  return result;
end $$;

create or replace function finance_private.finance_record_payment(
  p_request uuid,
  p_loan uuid,
  p_amount numeric,
  p_date date,
  p_method text,
  p_reference text default ''
) returns public.finance_payments language plpgsql security definer set search_path = '' as $$
declare
  previous public.finance_payments;
  result public.finance_payments;
  l public.finance_loans;
  b jsonb;
  i numeric := 0;
  capital numeric := 0;
  v_rem numeric;
  v_max numeric;
  v_inst public.finance_loan_installments;
  v_row_i numeric;
  v_row_p numeric;
  v_alloc_rows jsonb := '[]'::jsonb;
  v_alloc_item jsonb;
  v_next_due date;
  v_ref text := coalesce(p_reference, '');
  v_biz_date date := finance_private.business_date();
begin
  perform finance_private.assert_owner();
  if p_request is null then
    raise exception 'Request ID required';
  end if;
  if p_date is null then
    raise exception 'Payment date required';
  end if;
  if p_method is null or p_method not in ('cash', 'bank', 'upi', 'other') then
    raise exception 'Select a valid payment method';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_request::text, 0));
  select * into previous from public.finance_payments where request_id = p_request;
  if found then
    if previous.loan_id is distinct from p_loan
      or previous.amount is distinct from p_amount
      or previous.paid_on is distinct from p_date
      or previous.method is distinct from p_method
      or previous.reference is distinct from v_ref then
      raise exception 'Request ID payload mismatch';
    end if;
    return previous;
  end if;
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) then
    raise exception 'Positive amount with at most two decimals required';
  end if;
  if p_date > v_biz_date then
    raise exception 'Payment date cannot be in the future';
  end if;

  select * into l from public.finance_loans where id = p_loan for update;
  if not found then
    raise exception 'Loan not found';
  end if;
  if p_date < l.disbursed_on then
    raise exception 'Payment date cannot be before the loan disbursement date';
  end if;

  if l.terms_code in ('installment_reducing_v1', 'installment_flat_v1', 'installment_flat_v2') then
    b := finance_private.balance(p_loan);
    v_max := (b->>'max_payment')::numeric;
    if p_amount > v_max then
      raise exception 'Payment exceeds outstanding balance';
    end if;

    v_rem := p_amount;
    for v_inst in
      select *
      from public.finance_loan_installments
      where loan_id = p_loan
        and (principal_paid < principal_due or interest_paid < interest_due)
      order by installment_number asc
      for update
    loop
      exit when v_rem <= 0;
      v_row_i := least(v_rem, v_inst.interest_due - v_inst.interest_paid);
      v_rem := v_rem - v_row_i;
      v_row_p := least(v_rem, v_inst.principal_due - v_inst.principal_paid);
      v_rem := v_rem - v_row_p;

      if v_row_i > 0 or v_row_p > 0 then
        update public.finance_loan_installments
        set
          interest_paid = interest_paid + v_row_i,
          principal_paid = principal_paid + v_row_p,
          paid_on = case
            when (interest_paid + v_row_i) = interest_due
              and (principal_paid + v_row_p) = principal_due
            then greatest(coalesce(paid_on, p_date), p_date)
            else paid_on
          end
        where id = v_inst.id;

        i := i + v_row_i;
        capital := capital + v_row_p;
        v_alloc_rows := v_alloc_rows || jsonb_build_array(
          jsonb_build_object(
            'installment_id', v_inst.id,
            'installment_number', v_inst.installment_number,
            'interest_paid', v_row_i,
            'principal_paid', v_row_p
          )
        );
      end if;
    end loop;

    if v_rem <> 0 then
      raise exception 'Payment allocation mismatch';
    end if;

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
      l.next_due_on
    ) into v_next_due;

    update public.finance_loans
    set next_due_on = v_next_due
    where id = p_loan;

    insert into public.finance_payments(request_id, loan_id, amount, interest_paid, principal_paid, paid_on, method, reference, actor)
    values (p_request, p_loan, p_amount, i, capital, p_date, p_method, v_ref, auth.uid())
    returning * into result;

    for v_alloc_item in select * from jsonb_array_elements(v_alloc_rows) loop
      insert into public.finance_installment_allocations(
        payment_id,
        loan_id,
        installment_id,
        installment_number,
        interest_paid,
        principal_paid
      )
      values (
        result.id,
        p_loan,
        (v_alloc_item->>'installment_id')::uuid,
        (v_alloc_item->>'installment_number')::integer,
        (v_alloc_item->>'interest_paid')::numeric,
        (v_alloc_item->>'principal_paid')::numeric
      );
    end loop;

    insert into public.finance_audit_events(actor, action, entity_id, details)
    values (
      auth.uid(),
      'payment.recorded',
      result.id,
      jsonb_build_object(
        'request_id', p_request,
        'loan_id', p_loan,
        'terms_code', l.terms_code,
        'paid_on', p_date,
        'backdated', p_date < v_biz_date,
        'allocations', v_alloc_rows
      )
    );
    return result;
  else
    perform finance_private.post_due(p_loan);
    b := finance_private.balance(p_loan);
    if p_amount > (b->>'total')::numeric then
      raise exception 'Payment exceeds outstanding balance';
    end if;
    i := least(p_amount, (b->>'interest')::numeric);
    capital := p_amount - i;
    insert into public.finance_payments(request_id, loan_id, amount, interest_paid, principal_paid, paid_on, method, reference, actor)
    values (p_request, p_loan, p_amount, i, capital, p_date, p_method, v_ref, auth.uid())
    returning * into result;

    if capital > 0 and p_date < v_biz_date then
      perform finance_private.recalculate_monthly_charges_after(p_loan, p_date);
    end if;

    insert into public.finance_audit_events(actor, action, entity_id, details)
    values (
      auth.uid(),
      'payment.recorded',
      result.id,
      jsonb_build_object(
        'request_id', p_request,
        'loan_id', p_loan,
        'paid_on', p_date,
        'backdated', p_date < v_biz_date
      )
    );
    return result;
  end if;
end $$;

revoke all on function finance_private.recalculate_monthly_charges_after(uuid, date) from public, anon, authenticated;
grant execute on function finance_private.recalculate_monthly_charges_after(uuid, date) to service_role;

notify pgrst, 'reload schema';

commit;
