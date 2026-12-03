-- Harden security boundaries, enforce primary-owner governance over financer accounts
-- and permanent ledger purge, move public SECURITY DEFINER bodies into finance_private,
-- and clean up client auth accounts/sessions upon client deletion.

begin;

create or replace function finance_private.is_primary_owner()
returns boolean language sql stable security definer set search_path = '' as $$
  select finance_private.is_owner()
    and exists (
      select 1
      from auth.users u
      join finance_private.app_config c on lower(u.email) = lower(c.owner_email)
      where u.id = auth.uid()
    );
$$;

create or replace function finance_private.assert_primary_owner()
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not finance_private.is_primary_owner() then
    raise exception 'Primary administrator access required' using errcode = '42501';
  end if;
end;
$$;

create or replace function finance_private.finance_service_context(p_user uuid, p_session uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'role', p.role,
    'active', p.active,
    'email', u.email,
    'verified', finance_private.verified_owner(p_user, p_session),
    'session_live', finance_private.live_session(p_user, p_session),
    'client_id', c.id,
    'client_active', c.active,
    'is_primary', exists (
      select 1 from finance_private.app_config cfg
      where cfg.singleton and lower(cfg.owner_email) = lower(u.email)
    )
  )
  from public.finance_profiles p
  join auth.users u on u.id = p.user_id
  left join public.finance_clients c on c.auth_user_id = p.user_id
  where p.user_id = p_user;
$$;

-- Move client/loan management SECURITY DEFINER implementations into finance_private
-- and expose thin SECURITY INVOKER wrappers in public to eliminate linter warnings.
create or replace function finance_private.update_client(
  p_client uuid,
  p_name text,
  p_phone text default '',
  p_address text default '',
  p_work text default ''
) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform finance_private.assert_owner();
  if p_name is null or length(trim(p_name)) < 1 or length(trim(p_name)) > 100 then
    raise exception 'Client name must be 1 to 100 characters';
  end if;
  update public.finance_clients
  set name = trim(p_name),
      phone = coalesce(p_phone, ''),
      address = coalesce(p_address, ''),
      work = coalesce(p_work, '')
  where id = p_client;
  if not found then
    raise exception 'Client not found';
  end if;
  insert into public.finance_audit_events(actor, action, entity_id)
  values (auth.uid(), 'client.updated', p_client);
end $$;

create or replace function public.finance_update_client(
  p_client uuid,
  p_name text,
  p_phone text default '',
  p_address text default '',
  p_work text default ''
) returns void language sql security invoker set search_path = '' as $$
  select finance_private.update_client($1, $2, $3, $4, $5);
$$;

create or replace function finance_private.update_loan_rate(
  p_loan uuid,
  p_rate numeric
) returns void language plpgsql security definer set search_path = '' as $$
declare
  v_terms text;
begin
  perform finance_private.assert_owner();
  if p_rate is null or p_rate < 0 or p_rate > 100 or p_rate <> round(p_rate, 4) then
    raise exception 'Monthly interest rate must be between 0 and 100%%';
  end if;
  select terms_code into v_terms from public.finance_loans where id = p_loan for update;
  if not found then
    raise exception 'Loan not found';
  end if;
  if v_terms <> 'monthly_remaining_v1' then
    raise exception 'Cannot change interest rate on a frozen installment schedule loan';
  end if;
  update public.finance_loans
  set monthly_rate = p_rate
  where id = p_loan;
  insert into public.finance_audit_events(actor, action, entity_id)
  values (auth.uid(), 'loan.rate_updated', p_loan);
end $$;

create or replace function public.finance_update_loan_rate(
  p_loan uuid,
  p_rate numeric
) returns void language sql security invoker set search_path = '' as $$
  select finance_private.update_loan_rate($1, $2);
$$;

create or replace function finance_private.delete_client_history(
  p_client uuid
) returns void language plpgsql security definer set search_path = '' as $$
declare
  v_loan_ids uuid[];
  v_query_ids uuid[];
  v_auth_user_id uuid;
begin
  perform finance_private.assert_owner();

  select auth_user_id into v_auth_user_id
  from public.finance_clients where id = p_client for update;
  if not found then
    raise exception 'Client not found';
  end if;

  select coalesce(array_agg(id), '{}') into v_loan_ids
  from public.finance_loans where client_id = p_client;

  select coalesce(array_agg(id), '{}') into v_query_ids
  from public.finance_queries where client_id = p_client;

  delete from public.finance_installment_allocations where loan_id = any(v_loan_ids);
  delete from public.finance_payments where loan_id = any(v_loan_ids);
  delete from public.finance_loan_installments where loan_id = any(v_loan_ids);
  delete from public.finance_interest_charges where loan_id = any(v_loan_ids);
  delete from finance_private.disbursement_requests where loan_id = any(v_loan_ids);
  delete from public.finance_loans where id = any(v_loan_ids);

  delete from public.finance_query_messages where query_id = any(v_query_ids);
  delete from public.finance_queries where id = any(v_query_ids);

  delete from finance_private.credential_resets where client_id = p_client;
  delete from public.finance_vault_items where client_id = p_client;

  delete from public.finance_clients where id = p_client;

  -- Remove any orphaned client login/sessions immediately upon client deletion.
  if v_auth_user_id is not null then
    delete from auth.sessions where user_id = v_auth_user_id;
    delete from public.finance_profiles where user_id = v_auth_user_id and role = 'client';
    delete from auth.users where id = v_auth_user_id;
  end if;

  insert into public.finance_audit_events(actor, action, entity_id)
  values (auth.uid(), 'client.deleted', p_client);
end $$;

create or replace function public.finance_delete_client_history(
  p_client uuid
) returns void language sql security invoker set search_path = '' as $$
  select finance_private.delete_client_history($1);
$$;

-- Reserve irreversible full-ledger purge strictly for the primary administrator.
create or replace function finance_private.purge_ledger(p_confirmation text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  client_users uuid[];
begin
  perform finance_private.assert_primary_owner();
  if p_confirmation is distinct from 'PURGE-VELMURUGAN-FINANCE' then
    raise exception 'Exact confirmation phrase required';
  end if;

  lock table public.finance_profiles, public.finance_clients,
    public.finance_loans, public.finance_loan_installments, public.finance_installment_allocations,
    public.finance_payments, public.finance_interest_charges,
    public.finance_queries, public.finance_query_messages, public.finance_vault_items,
    public.finance_audit_events, finance_private.credential_resets,
    finance_private.disbursement_requests in share row exclusive mode;

  select coalesce(array_agg(user_id), '{}') into client_users
  from public.finance_profiles where role = 'client';

  delete from public.finance_query_messages;
  delete from public.finance_queries;
  delete from public.finance_vault_items;
  delete from finance_private.credential_resets;
  delete from finance_private.disbursement_requests;
  delete from public.finance_installment_allocations;
  delete from public.finance_payments;
  delete from public.finance_loan_installments;
  delete from public.finance_interest_charges;
  delete from public.finance_loans;
  delete from public.finance_audit_events;
  delete from public.finance_clients;
  delete from public.finance_profiles where role = 'client';
  delete from auth.users where id = any(client_users);
end $$;

-- Financer directory, access revocation, and session revocation controls.
create or replace function finance_private.list_financers()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_result jsonb;
begin
  perform finance_private.assert_primary_owner();

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'user_id', p.user_id,
        'email', u.email,
        'active', p.active,
        'is_primary', lower(u.email) = lower(c.owner_email),
        'is_self', p.user_id = auth.uid(),
        'created_at', (
          select min(e.recorded_at)
          from public.finance_audit_events e
          where e.entity_id = p.user_id and e.action in ('owner.provisioned', 'owner.created')
        ),
        'active_sessions', (
          select count(*)::int
          from auth.sessions s
          where s.user_id = p.user_id and (s.not_after is null or s.not_after > now())
        ),
        'last_verified_at', (
          select max(v.expires_at)
          from finance_private.owner_verifications v
          where v.user_id = p.user_id and v.expires_at > now()
        )
      )
      order by (lower(u.email) = lower(c.owner_email)) desc, lower(u.email) asc
    ),
    '[]'::jsonb
  ) into v_result
  from public.finance_profiles p
  join auth.users u on u.id = p.user_id
  cross join finance_private.app_config c
  where p.role = 'owner' and c.singleton;

  return v_result;
end $$;

create or replace function public.finance_list_financers()
returns jsonb language sql security invoker set search_path = '' as $$
  select finance_private.list_financers();
$$;

create or replace function finance_private.set_financer_active(p_user uuid, p_active boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_email text;
  v_primary_email text;
begin
  perform finance_private.assert_primary_owner();
  if p_user is null or p_active is null then
    raise exception 'Financer ID and active status required';
  end if;
  if p_user = auth.uid() then
    raise exception 'Cannot change access for your own primary administrator session';
  end if;

  select u.email into v_email
  from public.finance_profiles p
  join auth.users u on u.id = p.user_id
  where p.user_id = p_user and p.role = 'owner'
  for update of p;
  if not found then
    raise exception 'Financer account not found';
  end if;

  select owner_email into v_primary_email from finance_private.app_config where singleton;
  if lower(v_email) = lower(v_primary_email) then
    raise exception 'Cannot disable the primary administrator account';
  end if;

  update public.finance_profiles
  set active = p_active
  where user_id = p_user and role = 'owner';

  if not p_active then
    delete from finance_private.owner_verifications where user_id = p_user;
    delete from finance_private.email_challenges where user_id = p_user;
    delete from auth.sessions where user_id = p_user;
  end if;

  insert into public.finance_audit_events(actor, action, entity_id, details)
  values (
    auth.uid(),
    'owner.access_changed',
    p_user,
    jsonb_build_object('active', p_active, 'email', lower(v_email))
  );
end $$;

create or replace function public.finance_set_financer_active(p_user uuid, p_active boolean)
returns void language sql security invoker set search_path = '' as $$
  select finance_private.set_financer_active($1, $2);
$$;

create or replace function finance_private.revoke_other_sessions()
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_session uuid := nullif(auth.jwt()->>'session_id', '')::uuid;
  v_revoked integer := 0;
begin
  perform finance_private.assert_owner();

  delete from finance_private.owner_verifications
  where user_id = auth.uid() and session_id is distinct from v_session;

  delete from finance_private.email_challenges
  where user_id = auth.uid() and session_id is distinct from v_session;

  delete from auth.sessions
  where user_id = auth.uid() and id is distinct from v_session;
  get diagnostics v_revoked = row_count;

  insert into public.finance_audit_events(actor, action, entity_id, details)
  values (
    auth.uid(),
    'owner.sessions_revoked',
    auth.uid(),
    jsonb_build_object('revoked_count', v_revoked)
  );

  return v_revoked;
end $$;

create or replace function public.finance_revoke_other_sessions()
returns integer language sql security invoker set search_path = '' as $$
  select finance_private.revoke_other_sessions();
$$;

create or replace function finance_private.finance_service_audit_owner_created(
  p_actor uuid,
  p_new_owner uuid,
  p_email text
) returns void language plpgsql security definer set search_path = '' as $$
begin
  insert into public.finance_audit_events(actor, action, entity_id, details)
  values (p_actor, 'owner.created', p_new_owner, jsonb_build_object('email', lower(trim(p_email))));
end $$;

create or replace function public.finance_service_audit_owner_created(
  p_actor uuid,
  p_new_owner uuid,
  p_email text
) returns void language sql security invoker set search_path = '' as $$
  select finance_private.finance_service_audit_owner_created($1, $2, $3);
$$;

revoke all on function finance_private.is_primary_owner() from public, anon;
grant execute on function finance_private.is_primary_owner() to authenticated;

revoke all on function finance_private.assert_primary_owner() from public, anon, authenticated;
grant execute on function finance_private.assert_primary_owner() to service_role;

revoke all on function finance_private.update_client(uuid, text, text, text, text) from public, anon;
grant execute on function finance_private.update_client(uuid, text, text, text, text) to authenticated;
revoke all on function public.finance_update_client(uuid, text, text, text, text) from public, anon;
grant execute on function public.finance_update_client(uuid, text, text, text, text) to authenticated;

revoke all on function finance_private.update_loan_rate(uuid, numeric) from public, anon;
grant execute on function finance_private.update_loan_rate(uuid, numeric) to authenticated;
revoke all on function public.finance_update_loan_rate(uuid, numeric) from public, anon;
grant execute on function public.finance_update_loan_rate(uuid, numeric) to authenticated;

revoke all on function finance_private.delete_client_history(uuid) from public, anon;
grant execute on function finance_private.delete_client_history(uuid) to authenticated;
revoke all on function public.finance_delete_client_history(uuid) from public, anon;
grant execute on function public.finance_delete_client_history(uuid) to authenticated;

revoke all on function finance_private.list_financers() from public, anon;
grant execute on function finance_private.list_financers() to authenticated;
revoke all on function public.finance_list_financers() from public, anon;
grant execute on function public.finance_list_financers() to authenticated;

revoke all on function finance_private.set_financer_active(uuid, boolean) from public, anon;
grant execute on function finance_private.set_financer_active(uuid, boolean) to authenticated;
revoke all on function public.finance_set_financer_active(uuid, boolean) from public, anon;
grant execute on function public.finance_set_financer_active(uuid, boolean) to authenticated;

revoke all on function finance_private.revoke_other_sessions() from public, anon;
grant execute on function finance_private.revoke_other_sessions() to authenticated;
revoke all on function public.finance_revoke_other_sessions() from public, anon;
grant execute on function public.finance_revoke_other_sessions() to authenticated;

revoke all on function finance_private.finance_service_audit_owner_created(uuid, uuid, text) from public, anon, authenticated;
grant execute on function finance_private.finance_service_audit_owner_created(uuid, uuid, text) to service_role;
revoke all on function public.finance_service_audit_owner_created(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.finance_service_audit_owner_created(uuid, uuid, text) to service_role;

commit;
notify pgrst, 'reload schema';
