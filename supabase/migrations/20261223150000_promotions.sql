-- Shared persisted promotional banners managed by verified financiers and displayed to active clients.

begin;

create table if not exists public.finance_promotions (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(trim(title)) between 1 and 120),
  image_data_url text not null check (
    length(image_data_url) between 32 and 2500000
    and image_data_url ~ '^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$'
  ),
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_finance_promotions_active_order
  on public.finance_promotions (is_active, sort_order, created_at desc);

alter table public.finance_promotions enable row level security;

revoke all on public.finance_promotions from anon;
revoke all on public.finance_promotions from public;
grant select, insert, update, delete on public.finance_promotions to authenticated;

drop policy if exists promotions_owner_read on public.finance_promotions;
create policy promotions_owner_read
  on public.finance_promotions
  for select
  to authenticated
  using ((select finance_private.is_owner()));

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
        and finance_private.can_read_client(c.id)
    )
  );

drop policy if exists promotions_owner_insert on public.finance_promotions;
create policy promotions_owner_insert
  on public.finance_promotions
  for insert
  to authenticated
  with check ((select finance_private.is_owner()));

drop policy if exists promotions_owner_update on public.finance_promotions;
create policy promotions_owner_update
  on public.finance_promotions
  for update
  to authenticated
  using ((select finance_private.is_owner()))
  with check ((select finance_private.is_owner()));

drop policy if exists promotions_owner_delete on public.finance_promotions;
create policy promotions_owner_delete
  on public.finance_promotions
  for delete
  to authenticated
  using ((select finance_private.is_owner()));

commit;
