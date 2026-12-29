-- ============================================================================
-- Mahaveer Cake & Cafe Hub — Phase 2: Strict Row Level Security & Grants
-- ============================================================================

-- Private non-exposed schema for internal SECURITY DEFINER helper
create schema if not exists app_private;
revoke all on schema app_private from public, anon;
grant usage on schema app_private to authenticated;

-- Admin check helper (in private schema, checks auth.uid() explicitly, never user_metadata!)
create or replace function app_private.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    (select auth.uid()) is not null
    and exists (
      select 1
      from public.admin_users au
      where au.user_id = (select auth.uid())
    );
$$;

revoke execute on function app_private.is_admin() from public, anon;
grant execute on function app_private.is_admin() to authenticated;

-- Tighten Data API privileges (defense in depth alongside RLS)
revoke all on public.categories, public.products, public.product_variants,
  public.store_settings, public.orders, public.order_items,
  public.order_status_history, public.admin_users
  from anon, authenticated;

-- Public read-only catalog & store flags
grant select on public.categories, public.products, public.product_variants, public.store_settings to anon, authenticated;

-- Admin-managed writes (still strictly gated by RLS app_private.is_admin())
grant insert, update, delete on public.categories, public.products, public.product_variants to authenticated;
grant update on public.store_settings to authenticated;

-- Orders/history/admin_users: SELECT only for authenticated (still gated by RLS — zero public read!)
grant select on public.orders, public.order_items, public.order_status_history, public.admin_users to authenticated;

-- ---------------------------------------------------------------------------
-- 1. categories policies
-- ---------------------------------------------------------------------------
drop policy if exists "Public can read categories" on public.categories;
create policy "Public can read categories"
  on public.categories for select
  to anon, authenticated
  using (true);

drop policy if exists "Admins can insert categories" on public.categories;
create policy "Admins can insert categories"
  on public.categories for insert
  to authenticated
  with check ((select app_private.is_admin()));

drop policy if exists "Admins can update categories" on public.categories;
create policy "Admins can update categories"
  on public.categories for update
  to authenticated
  using ((select app_private.is_admin()))
  with check ((select app_private.is_admin()));

drop policy if exists "Admins can delete categories" on public.categories;
create policy "Admins can delete categories"
  on public.categories for delete
  to authenticated
  using ((select app_private.is_admin()));

-- ---------------------------------------------------------------------------
-- 2. products policies
-- ---------------------------------------------------------------------------
drop policy if exists "Anon can read available products" on public.products;
create policy "Anon can read available products"
  on public.products for select
  to anon
  using (is_available = true);

drop policy if exists "Authenticated can read available or admin all products" on public.products;
create policy "Authenticated can read available or admin all products"
  on public.products for select
  to authenticated
  using (is_available = true or (select app_private.is_admin()));

drop policy if exists "Admins can insert products" on public.products;
create policy "Admins can insert products"
  on public.products for insert
  to authenticated
  with check ((select app_private.is_admin()));

drop policy if exists "Admins can update products" on public.products;
create policy "Admins can update products"
  on public.products for update
  to authenticated
  using ((select app_private.is_admin()))
  with check ((select app_private.is_admin()));

drop policy if exists "Admins can delete products" on public.products;
create policy "Admins can delete products"
  on public.products for delete
  to authenticated
  using ((select app_private.is_admin()));

-- ---------------------------------------------------------------------------
-- 3. product_variants policies
-- ---------------------------------------------------------------------------
drop policy if exists "Anon can read available variants" on public.product_variants;
create policy "Anon can read available variants"
  on public.product_variants for select
  to anon
  using (is_available = true);

drop policy if exists "Authenticated can read available or admin all variants" on public.product_variants;
create policy "Authenticated can read available or admin all variants"
  on public.product_variants for select
  to authenticated
  using (is_available = true or (select app_private.is_admin()));

drop policy if exists "Admins can insert variants" on public.product_variants;
create policy "Admins can insert variants"
  on public.product_variants for insert
  to authenticated
  with check ((select app_private.is_admin()));

drop policy if exists "Admins can update variants" on public.product_variants;
create policy "Admins can update variants"
  on public.product_variants for update
  to authenticated
  using ((select app_private.is_admin()))
  with check ((select app_private.is_admin()));

drop policy if exists "Admins can delete variants" on public.product_variants;
create policy "Admins can delete variants"
  on public.product_variants for delete
  to authenticated
  using ((select app_private.is_admin()));

-- ---------------------------------------------------------------------------
-- 4. store_settings policies
-- ---------------------------------------------------------------------------
drop policy if exists "Public can read store settings" on public.store_settings;
create policy "Public can read store settings"
  on public.store_settings for select
  to anon, authenticated
  using (true);

drop policy if exists "Admins can update store settings" on public.store_settings;
create policy "Admins can update store settings"
  on public.store_settings for update
  to authenticated
  using ((select app_private.is_admin()))
  with check ((select app_private.is_admin()));

-- ---------------------------------------------------------------------------
-- 5. orders policies (ZERO anon access; ZERO client INSERT/UPDATE/DELETE)
-- ---------------------------------------------------------------------------
drop policy if exists "Admins can read orders" on public.orders;
create policy "Admins can read orders"
  on public.orders for select
  to authenticated
  using ((select app_private.is_admin()));

-- ---------------------------------------------------------------------------
-- 6. order_items policies (ZERO anon access; immutable from client)
-- ---------------------------------------------------------------------------
drop policy if exists "Admins can read order items" on public.order_items;
create policy "Admins can read order items"
  on public.order_items for select
  to authenticated
  using ((select app_private.is_admin()));

-- ---------------------------------------------------------------------------
-- 7. order_status_history policies (ZERO anon access; immutable from client)
-- ---------------------------------------------------------------------------
drop policy if exists "Admins can read order status history" on public.order_status_history;
create policy "Admins can read order status history"
  on public.order_status_history for select
  to authenticated
  using ((select app_private.is_admin()));

-- ---------------------------------------------------------------------------
-- 8. admin_users policies (users can ONLY verify their own membership)
-- ---------------------------------------------------------------------------
drop policy if exists "Users can check own admin membership" on public.admin_users;
create policy "Users can check own admin membership"
  on public.admin_users for select
  to authenticated
  using ((select auth.uid()) = user_id);
