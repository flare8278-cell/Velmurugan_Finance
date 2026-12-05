-- Full application audit hardening:
-- 1. Never post Rs 0.00 monthly interest charges or acquire locks on settled monthly loans (principal <= 0).
-- 2. Restrict post_due scanning in finance_get_workspace and post_all_due to open monthly_remaining_v1 loans so
--    installment loans or settled loans cannot waste scan capacity.
-- 3. In finance_record_monthly_split_payment, perform request_id advisory lock and idempotent replay check before
--    checking current business_date (matching finance_record_payment across midnight retries), and reject settled
--    monthly loans (principal <= 0 and interest <= 0).
-- 4. Normalize NULL p_reference to '' before idempotency mismatch comparison in finance_record_payment.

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
    from public.finance_loans l
    where l.client_id = any(client_ids)
      and l.terms_code = 'monthly_remaining_v1'
      and l.next_due_on <= finance_private.business_date()
      and ((finance_private.balance(l.id))->>'principal')::numeric > 0
    order by l.id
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

create or replace function finance_private.post_all_due() returns void language plpgsql security definer set search_path = '' as $$
declare l record;
begin
  for l in
    select id
    from public.finance_loans x
    where x.terms_code = 'monthly_remaining_v1'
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

  if p_date is distinct from finance_private.business_date() then
    raise exception 'Only current business-date payments supported';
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
begin
  perform finance_private.assert_owner();
  if p_request is null then
    raise exception 'Request ID required';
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
  if p_date is distinct from finance_private.business_date() then
    raise exception 'Only current business-date payments supported';
  end if;

  select * into l from public.finance_loans where id = p_loan for update;
  if not found then
    raise exception 'Loan not found';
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
            then p_date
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
    insert into public.finance_audit_events(actor, action, entity_id, details)
    values (auth.uid(), 'payment.recorded', result.id, jsonb_build_object('request_id', p_request, 'loan_id', p_loan));
    return result;
  end if;
end $$;

revoke all on function finance_private.post_due(uuid) from public, anon, authenticated;
grant execute on function finance_private.post_due(uuid) to service_role;

revoke all on function finance_private.post_all_due() from public, anon, authenticated;
grant execute on function finance_private.post_all_due() to service_role;

notify pgrst, 'reload schema';

commit;
