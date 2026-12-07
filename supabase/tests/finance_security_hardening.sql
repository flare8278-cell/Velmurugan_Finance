\set ON_ERROR_STOP on
begin;

-- Setup Primary Owner, Secondary Co-Financer (with two sessions), and Client with Login
insert into auth.users(id, email) values
  ('00000000-0000-0000-0000-000000000501', 'imran5426117@gmail.com'),
  ('00000000-0000-0000-0000-000000000502', 'cofinancer@example.invalid'),
  ('00000000-0000-0000-0000-000000000503', 'client.audit@clients.velmurugan.invalid');

insert into auth.sessions(id, user_id) values
  ('00000000-0000-0000-0000-000000000511', '00000000-0000-0000-0000-000000000501'),
  ('00000000-0000-0000-0000-000000000512', '00000000-0000-0000-0000-000000000501'),
  ('00000000-0000-0000-0000-000000000513', '00000000-0000-0000-0000-000000000502'),
  ('00000000-0000-0000-0000-000000000514', '00000000-0000-0000-0000-000000000503');

insert into public.finance_profiles(user_id, role, active) values
  ('00000000-0000-0000-0000-000000000501', 'owner', true),
  ('00000000-0000-0000-0000-000000000502', 'owner', true),
  ('00000000-0000-0000-0000-000000000503', 'client', true);

insert into finance_private.owner_verifications(user_id, session_id, expires_at) values
  ('00000000-0000-0000-0000-000000000501', '00000000-0000-0000-0000-000000000511', now() + interval '8 hours'),
  ('00000000-0000-0000-0000-000000000501', '00000000-0000-0000-0000-000000000512', now() + interval '30 days'),
  ('00000000-0000-0000-0000-000000000502', '00000000-0000-0000-0000-000000000513', now() + interval '8 hours');

-- 1. Verify moved public RPCs are no longer SECURITY DEFINER
do $$ begin
  if exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('finance_update_client', 'finance_update_loan_rate', 'finance_update_loan_record', 'finance_delete_client_history')
      and p.prosecdef
  ) then
    raise exception 'TEST FAIL: public wrapper remains SECURITY DEFINER';
  end if;
end $$;

-- 2. Verify Primary Owner identity, financer list, revoke other sessions, and secondary co-financer restrictions
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000501","session_id":"00000000-0000-0000-0000-000000000511"}', false);
set local role authenticated;

do $$
declare
  v_info jsonb;
  v_list jsonb;
  v_revoked int;
begin
  v_info := public.finance_session_info();
  if (v_info->>'is_primary')::boolean is distinct from true then
    raise exception 'TEST FAIL: primary owner not flagged is_primary: %', v_info;
  end if;

  v_list := public.finance_list_financers();
  if jsonb_array_length(v_list) <> 2 then
    raise exception 'TEST FAIL: expected 2 financers, got %', v_list;
  end if;

  v_revoked := public.finance_revoke_other_sessions();
  if v_revoked <> 1 then
    raise exception 'TEST FAIL: expected 1 other session revoked, got %', v_revoked;
  end if;

  -- Cannot disable self
  begin
    perform public.finance_set_financer_active('00000000-0000-0000-0000-000000000501', false);
    raise exception 'TEST FAIL: allowed disabling primary owner';
  exception when others then
    if sqlerrm not like '%Cannot%' then raise; end if;
  end;
end $$;

-- Switch to Secondary Co-Financer (session 513)
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000502","session_id":"00000000-0000-0000-0000-000000000513"}', false);

do $$
declare
  v_info jsonb;
begin
  v_info := public.finance_session_info();
  if (v_info->>'is_primary')::boolean is distinct from false then
    raise exception 'TEST FAIL: secondary co-financer marked primary: %', v_info;
  end if;

  -- Secondary co-financer MUST be blocked from financer directory, access changes, and ledger purge
  begin
    perform public.finance_list_financers();
    raise exception 'TEST FAIL: co-financer enumerated financer directory';
  exception when insufficient_privilege then null; end;

  begin
    perform public.finance_set_financer_active('00000000-0000-0000-0000-000000000501', false);
    raise exception 'TEST FAIL: co-financer mutated financer access';
  exception when insufficient_privilege then null; end;

  begin
    perform public.finance_purge_ledger('PURGE-VELMURUGAN-FINANCE');
    raise exception 'TEST FAIL: co-financer executed ledger purge';
  exception when insufficient_privilege then null; end;
end $$;

-- Co-financer can still create normal client while active
select public.finance_create_client('SEC001', 'Audited Client', '9876543210') as cid \gset
select set_config('test.sec.cid', :'cid', false);

-- Switch back to Primary Owner and revoke secondary co-financer
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000501","session_id":"00000000-0000-0000-0000-000000000511"}', false);
select public.finance_set_financer_active('00000000-0000-0000-0000-000000000502', false);

-- Verify co-financer session and verification were immediately destroyed and access fails
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000502","session_id":"00000000-0000-0000-0000-000000000513"}', false);
do $$ begin
  begin
    perform public.finance_create_client('SEC002', 'Blocked Revoked CoFinancer');
    raise exception 'TEST FAIL: revoked co-financer still wrote data';
  exception when insufficient_privilege then null; end;
end $$;

-- 3. Verify client deletion cleans up attached client auth.users / auth.sessions / finance_profiles
reset role;
update public.finance_clients set auth_user_id = '00000000-0000-0000-0000-000000000503'
where id = current_setting('test.sec.cid')::uuid;

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000501","session_id":"00000000-0000-0000-0000-000000000511"}', false);
set local role authenticated;
select public.finance_delete_client_history(:'cid');

reset role;
do $$ begin
  if exists(select 1 from auth.users where id = '00000000-0000-0000-0000-000000000503') then
    raise exception 'TEST FAIL: deleted client left orphan auth.users row';
  end if;
  if exists(select 1 from auth.sessions where user_id = '00000000-0000-0000-0000-000000000503') then
    raise exception 'TEST FAIL: deleted client left orphan auth.sessions row';
  end if;
  if exists(select 1 from public.finance_profiles where user_id = '00000000-0000-0000-0000-000000000503') then
    raise exception 'TEST FAIL: deleted client left orphan finance_profiles row';
  end if;
end $$;

-- Verify service-only password reset & abort RPCs are unreachable from authenticated role,
-- and verify primary-only co-financer password reset revokes target sessions cleanly.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000501","session_id":"00000000-0000-0000-0000-000000000511"}', false);
set local role authenticated;
do $$ begin
  begin
    perform public.finance_service_prepare_owner_password_reset(
      '00000000-0000-0000-0000-000000000501',
      '00000000-0000-0000-0000-000000000511',
      '00000000-0000-0000-0000-000000000502'
    );
    raise exception 'TEST FAIL: authenticated called prepare owner password reset';
  exception when insufficient_privilege then null; end;

  begin
    perform public.finance_service_abort_code(
      '00000000-0000-0000-0000-000000000501',
      '00000000-0000-0000-0000-000000000511',
      gen_random_uuid()
    );
    raise exception 'TEST FAIL: authenticated called abort code';
  exception when insufficient_privilege then null; end;
end $$;

reset role;
insert into auth.sessions(id, user_id) values
  ('00000000-0000-0000-0000-000000000515', '00000000-0000-0000-0000-000000000502');
insert into finance_private.owner_verifications(user_id, session_id, expires_at) values
  ('00000000-0000-0000-0000-000000000502', '00000000-0000-0000-0000-000000000515', now() + interval '8 hours');

do $$
declare
  v_prep jsonb;
begin
  -- Restore active = true so we test password reset while active
  update public.finance_profiles set active = true where user_id = '00000000-0000-0000-0000-000000000502';

  -- Secondary co-financer session cannot reset anyone's password even via service wrapper
  begin
    perform public.finance_service_prepare_owner_password_reset(
      '00000000-0000-0000-0000-000000000502',
      '00000000-0000-0000-0000-000000000515',
      '00000000-0000-0000-0000-000000000501'
    );
    raise exception 'TEST FAIL: co-financer prepared owner password reset';
  exception when insufficient_privilege then null; end;

  -- Primary cannot reset self via co-financer reset
  begin
    perform public.finance_service_prepare_owner_password_reset(
      '00000000-0000-0000-0000-000000000501',
      '00000000-0000-0000-0000-000000000511',
      '00000000-0000-0000-0000-000000000501'
    );
    raise exception 'TEST FAIL: primary prepared reset for self';
  exception when others then
    if sqlerrm not like '%Cannot reset your own%' then raise; end if;
  end;

  v_prep := public.finance_service_prepare_owner_password_reset(
    '00000000-0000-0000-0000-000000000501',
    '00000000-0000-0000-0000-000000000511',
    '00000000-0000-0000-0000-000000000502'
  );
  if v_prep->>'email' <> 'cofinancer@example.invalid' then
    raise exception 'TEST FAIL: unexpected prepare email payload: %', v_prep;
  end if;

  perform public.finance_service_finish_owner_password_reset(
    '00000000-0000-0000-0000-000000000501',
    '00000000-0000-0000-0000-000000000511',
    '00000000-0000-0000-0000-000000000502'
  );

  if exists(select 1 from auth.sessions where user_id = '00000000-0000-0000-0000-000000000502') then
    raise exception 'TEST FAIL: co-financer sessions survived password reset';
  end if;
  if exists(select 1 from finance_private.owner_verifications where user_id = '00000000-0000-0000-0000-000000000502') then
    raise exception 'TEST FAIL: co-financer verifications survived password reset';
  end if;
  if not exists(select 1 from public.finance_audit_events where action = 'owner.password_reset' and entity_id = '00000000-0000-0000-0000-000000000502') then
    raise exception 'TEST FAIL: missing owner.password_reset audit event';
  end if;
end $$;

rollback;
\echo 'PASS: primary governance, co-financer revocation, session revocation and clean client auth cascade'
