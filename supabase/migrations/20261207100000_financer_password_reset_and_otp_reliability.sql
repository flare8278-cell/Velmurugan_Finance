-- Support primary-administrator password resets for co-financer accounts
-- and clean up unsent OTP challenges when all email providers fail.

begin;

create or replace function finance_private.assert_service_primary_owner_target(
  p_actor uuid,
  p_session uuid,
  p_target uuid
) returns text language plpgsql security definer set search_path = '' as $$
declare
  v_primary_email text;
  v_actor_email text;
  v_target_email text;
begin
  if not finance_private.verified_owner(p_actor, p_session) then
    raise exception 'Verified owner required' using errcode = '42501';
  end if;

  select owner_email into v_primary_email
  from finance_private.app_config
  where singleton;

  select u.email into v_actor_email
  from public.finance_profiles p
  join auth.users u on u.id = p.user_id
  where p.user_id = p_actor
    and p.role = 'owner'
    and p.active;

  if v_primary_email is null or v_actor_email is null or lower(v_actor_email) <> lower(v_primary_email) then
    raise exception 'Only the primary administrator can reset co-financer passwords.' using errcode = '42501';
  end if;

  if p_target is null then
    raise exception 'Financer ID required';
  end if;
  if p_target = p_actor then
    raise exception 'Cannot reset your own primary administrator password here';
  end if;

  select lower(u.email) into v_target_email
  from public.finance_profiles p
  join auth.users u on u.id = p.user_id
  where p.user_id = p_target
    and p.role = 'owner'
  for update of p;

  if not found or v_target_email is null then
    raise exception 'Financer account not found';
  end if;
  if v_target_email = lower(v_primary_email) then
    raise exception 'Cannot reset the primary administrator password';
  end if;

  return v_target_email;
end $$;

create or replace function finance_private.finance_service_prepare_owner_password_reset(
  p_actor uuid,
  p_session uuid,
  p_target uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_target_email text;
begin
  v_target_email := finance_private.assert_service_primary_owner_target(p_actor, p_session, p_target);
  return jsonb_build_object('email', v_target_email);
end $$;

create or replace function public.finance_service_prepare_owner_password_reset(
  p_actor uuid,
  p_session uuid,
  p_target uuid
) returns jsonb language sql security invoker set search_path = '' as $$
  select finance_private.finance_service_prepare_owner_password_reset($1, $2, $3);
$$;

create or replace function finance_private.finance_service_finish_owner_password_reset(
  p_actor uuid,
  p_session uuid,
  p_target uuid,
  p_login_limit_key text default null
) returns void language plpgsql security definer set search_path = '' as $$
declare
  v_target_email text;
begin
  v_target_email := finance_private.assert_service_primary_owner_target(p_actor, p_session, p_target);

  -- Force existing co-financer sessions to sign in again with the updated password + OTP.
  delete from finance_private.owner_verifications where user_id = p_target;
  delete from finance_private.email_challenges where user_id = p_target;
  delete from auth.sessions where user_id = p_target;

  if nullif(trim(coalesce(p_login_limit_key, '')), '') is not null then
    delete from finance_private.login_limits where key = p_login_limit_key;
  end if;

  insert into public.finance_audit_events(actor, action, entity_id, details)
  values (
    p_actor,
    'owner.password_reset',
    p_target,
    jsonb_build_object('email', v_target_email)
  );
end $$;

create or replace function public.finance_service_finish_owner_password_reset(
  p_actor uuid,
  p_session uuid,
  p_target uuid,
  p_login_limit_key text default null
) returns void language sql security invoker set search_path = '' as $$
  select finance_private.finance_service_finish_owner_password_reset($1, $2, $3, $4);
$$;

create or replace function finance_private.finance_service_abort_code(
  p_user uuid,
  p_session uuid,
  p_id uuid
) returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from finance_private.email_challenges
  where id = p_id
    and user_id = p_user
    and session_id = p_session
    and not consumed
    and attempts = 0;
end $$;

create or replace function public.finance_service_abort_code(
  p_user uuid,
  p_session uuid,
  p_id uuid
) returns void language sql security invoker set search_path = '' as $$
  select finance_private.finance_service_abort_code($1, $2, $3);
$$;

revoke all on function finance_private.assert_service_primary_owner_target(uuid, uuid, uuid) from public, anon, authenticated, service_role;

revoke all on function finance_private.finance_service_prepare_owner_password_reset(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function finance_private.finance_service_prepare_owner_password_reset(uuid, uuid, uuid) to service_role;
revoke all on function public.finance_service_prepare_owner_password_reset(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.finance_service_prepare_owner_password_reset(uuid, uuid, uuid) to service_role;

revoke all on function finance_private.finance_service_finish_owner_password_reset(uuid, uuid, uuid, text) from public, anon, authenticated;
grant execute on function finance_private.finance_service_finish_owner_password_reset(uuid, uuid, uuid, text) to service_role;
revoke all on function public.finance_service_finish_owner_password_reset(uuid, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.finance_service_finish_owner_password_reset(uuid, uuid, uuid, text) to service_role;

revoke all on function finance_private.finance_service_abort_code(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function finance_private.finance_service_abort_code(uuid, uuid, uuid) to service_role;
revoke all on function public.finance_service_abort_code(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.finance_service_abort_code(uuid, uuid, uuid) to service_role;

commit;
notify pgrst, 'reload schema';
