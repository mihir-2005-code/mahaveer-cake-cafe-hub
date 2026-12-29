-- ============================================================================
-- Mahaveer Cake & Cafe Hub — Phase 1: Initial Database Schema
-- Tables: categories, products, product_variants, store_settings,
--         orders, order_items, order_status_history, admin_users
-- Note: RLS is enabled on EVERY table immediately. Policies are added in Phase 2.
-- ============================================================================

-- Utility trigger: keep updated_at fresh on row updates
create or replace function public.set_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- Sequence + generator for readable unique order numbers (e.g., MC-20261229-0001)
create sequence if not exists public.order_number_seq
  start with 1
  increment by 1
  no minvalue
  no maxvalue
  cache 1;

create or replace function public.generate_order_number()
returns text
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_seq bigint;
  v_date text;
begin
  v_seq := nextval('public.order_number_seq');
  v_date := to_char(now() at time zone 'Asia/Kolkata', 'YYYYMMDD');
  return 'MC-' || v_date || '-' || lpad(v_seq::text, 4, '0');
end;
$$;

-- Lock down sequence/helper execution from public/anon callers
revoke all on sequence public.order_number_seq from public, anon, authenticated;
revoke execute on function public.generate_order_number() from public, anon, authenticated;

-- 1. Categories
create table if not exists public.categories (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) between 1 and 80),
  slug text not null unique check (slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'),
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

-- 2. Products
create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  category_id uuid not null references public.categories(id) on delete restrict,
  sku text not null unique check (sku ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'),
  name text not null check (char_length(trim(name)) between 1 and 120),
  description text not null default '' check (char_length(description) <= 500),
  price numeric(10,2) not null check (price >= 0),
  image_url text,
  badge text check (badge is null or char_length(trim(badge)) <= 40),
  is_vegetarian boolean not null default true,
  is_available boolean not null default true,
  allow_extra_cheese boolean not null default false,
  extra_cheese_price numeric(10,2) not null default 0 check (extra_cheese_price >= 0),
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint products_extra_cheese_consistency check (
    (allow_extra_cheese = false and extra_cheese_price = 0)
    or (allow_extra_cheese = true and extra_cheese_price >= 0)
  )
);

create index if not exists idx_products_category_id on public.products(category_id);
create index if not exists idx_products_available on public.products(is_available);

drop trigger if exists trg_products_updated_at on public.products;
create trigger trg_products_updated_at
  before update on public.products
  for each row execute function public.set_updated_at();

-- 3. Product Variants (Pizza S/M/L, Pasta White/Red Sauce)
create table if not exists public.product_variants (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  label text not null check (char_length(trim(label)) between 1 and 60),
  price numeric(10,2) not null check (price >= 0),
  is_default boolean not null default false,
  is_available boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  unique (product_id, label)
);

create index if not exists idx_product_variants_product_id on public.product_variants(product_id);

-- 4. Store Settings (single row, id = 1)
create table if not exists public.store_settings (
  id integer primary key check (id = 1),
  upi_enabled boolean not null default false,
  upi_id text check (upi_id is null or char_length(trim(upi_id)) between 3 and 120),
  upi_payee_name text not null default 'Mahaveer Cake & Cafe Hub',
  free_treat_threshold numeric(10,2) not null default 999 check (free_treat_threshold >= 0),
  free_treat_options text[] not null default array['Cold Cappuccino', 'Choco Lava'],
  is_accepting_orders boolean not null default true,
  updated_at timestamptz not null default now(),
  constraint store_settings_upi_required check (
    upi_enabled = false or (upi_id is not null and char_length(trim(upi_id)) >= 3)
  )
);

drop trigger if exists trg_store_settings_updated_at on public.store_settings;
create trigger trg_store_settings_updated_at
  before update on public.store_settings
  for each row execute function public.set_updated_at();

-- 5. Orders
create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  order_number text not null unique default public.generate_order_number(),
  client_request_id uuid unique,
  customer_name text not null check (char_length(trim(customer_name)) between 2 and 100),
  customer_phone text not null check (customer_phone ~ '^[0-9+\-\s()]{8,20}$'),
  delivery_address text check (delivery_address is null or char_length(trim(delivery_address)) <= 500),
  fulfillment_type text not null check (fulfillment_type in ('pickup', 'delivery')),
  special_instructions text check (special_instructions is null or char_length(special_instructions) <= 500),
  subtotal numeric(10,2) not null check (subtotal >= 0),
  total_amount numeric(10,2) not null check (total_amount >= 0),
  free_treat_selected text check (free_treat_selected is null or char_length(trim(free_treat_selected)) <= 80),
  payment_method text not null check (payment_method in ('cash_on_pickup', 'cash_on_delivery', 'upi')),
  payment_status text not null default 'unpaid' check (payment_status in ('unpaid', 'pending_verification', 'paid')),
  order_status text not null default 'pending' check (
    order_status in ('pending', 'accepted', 'rejected', 'preparing', 'ready', 'out_for_delivery', 'completed', 'cancelled')
  ),
  tracking_token_hash text not null unique check (char_length(tracking_token_hash) = 64),
  realtime_channel text not null unique check (char_length(realtime_channel) >= 16),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint orders_delivery_address_required check (
    fulfillment_type = 'pickup'
    or (delivery_address is not null and char_length(trim(delivery_address)) >= 5)
  ),
  constraint orders_payment_fulfillment_match check (
    (payment_method = 'cash_on_pickup' and fulfillment_type = 'pickup')
    or (payment_method = 'cash_on_delivery' and fulfillment_type = 'delivery')
    or (payment_method = 'upi')
  )
);

create index if not exists idx_orders_status_created on public.orders(order_status, created_at desc);
create index if not exists idx_orders_created_at on public.orders(created_at desc);
create index if not exists idx_orders_payment_status on public.orders(payment_status);

drop trigger if exists trg_orders_updated_at on public.orders;
create trigger trg_orders_updated_at
  before update on public.orders
  for each row execute function public.set_updated_at();

-- 6. Order Items (immutable price & name snapshots)
create table if not exists public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  product_id uuid references public.products(id) on delete set null,
  variant_id uuid references public.product_variants(id) on delete set null,
  product_name text not null check (char_length(trim(product_name)) between 1 and 120),
  variant_label text check (variant_label is null or char_length(trim(variant_label)) <= 80),
  extra_cheese boolean not null default false,
  quantity integer not null check (quantity between 1 and 50),
  unit_price numeric(10,2) not null check (unit_price >= 0),
  subtotal numeric(10,2) not null check (subtotal >= 0),
  created_at timestamptz not null default now(),
  constraint order_items_subtotal_matches check (subtotal = round(unit_price * quantity, 2))
);

create index if not exists idx_order_items_order_id on public.order_items(order_id);
create index if not exists idx_order_items_product_id on public.order_items(product_id);

-- 7. Order Status History (for customer tracking timeline)
create table if not exists public.order_status_history (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  status text not null check (
    status in ('pending', 'accepted', 'rejected', 'preparing', 'ready', 'out_for_delivery', 'completed', 'cancelled')
  ),
  note text check (note is null or char_length(note) <= 300),
  changed_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists idx_order_status_history_order_id on public.order_status_history(order_id, created_at asc);

-- 8. Admin Users (explicit allowlist of authorized Supabase Auth users)
create table if not exists public.admin_users (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

-- Enable Row Level Security on EVERY table immediately (default deny until Phase 2 policies)
alter table public.categories enable row level security;
alter table public.products enable row level security;
alter table public.product_variants enable row level security;
alter table public.store_settings enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.order_status_history enable row level security;
alter table public.admin_users enable row level security;
