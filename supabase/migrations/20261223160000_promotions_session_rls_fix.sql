-- Enforce live-session verification via finance_private.can_read_client(c.id) on
-- client promotion reads and explicitly revoke PUBLIC privileges on finance_promotions.

begin;

revoke all on public.finance_promotions from public, anon;
grant select, insert, update, delete on public.finance_promotions to authenticated;

drop policy if exists promotions_client_read on public.finance_promotions;
create policy promotions_client_read
  on public.finance_promotions
  for select
  to authenticated
  using (
    is_active = true
    and exists (
      select 1
      from public.finance_clients c
      where c.auth_user_id = (select auth.uid())
        and c.active = true
        and (select finance_private.can_read_client(c.id))
    )
  );

commit;
