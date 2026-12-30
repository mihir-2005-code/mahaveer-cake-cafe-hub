-- ============================================================================
-- Mahaveer Cake & Cafe Hub — Order History Vault, Atomic RPCs & Notifications
-- Fixes:
--   1. Idempotency secret hash for safe duplicate-order tracking recovery
--   2. PostgreSQL-backed guest order history vaults (multi-device sessions +
--      hashed recovery codes + expiring single-order tracking grants + rate limit)
--   3. Notification delivery log with DB-level deduplication (WhatsApp ready)
--   4. Atomic transactional RPCs for order creation & status transitions
-- ============================================================================

-- 1. Safe duplicate-order verification secret hash on public.orders
alter table public.orders
  add column if not exists idempotency_secret_hash text
  check (idempotency_secret_hash is null or char_length(idempotency_secret_hash) = 64);

-- 2. Persistent Guest Order History Vaults (zero raw credentials stored!)
create table if not exists public.customer_order_vaults (
  id uuid primary key default gen_random_uuid(),
  recovery_code_hash text not null unique check (char_length(recovery_code_hash) = 64),
  created_at timestamptz not null default now(),
  last_accessed_at timestamptz
);

-- Multiple independent device sessions per vault (so recovering on phone #2
-- never logs out phone #1, and only SHA-256 hashes are stored!)
create table if not exists public.customer_vault_sessions (
  id uuid primary key default gen_random_uuid(),
  vault_id uuid not null references public.customer_order_vaults(id) on delete cascade,
  session_token_hash text not null unique check (char_length(session_token_hash) = 64),
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);

create index if not exists idx_customer_vault_sessions_vault_id
  on public.customer_vault_sessions(vault_id);

-- Links orders to a customer's persistent vault
create table if not exists public.customer_vault_orders (
  id uuid primary key default gen_random_uuid(),
  vault_id uuid not null references public.customer_order_vaults(id) on delete cascade,
  order_id uuid not null references public.orders(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (vault_id, order_id)
);

create index if not exists idx_customer_vault_orders_vault_id
  on public.customer_vault_orders(vault_id);
create index if not exists idx_customer_vault_orders_order_id
  on public.customer_vault_orders(order_id);

-- 3. Short-lived, single-order tracking grants (SHA-256 hashed only!)
-- Allows verified history retrieval & verified duplicate recovery to issue
-- a working tracking link scoped strictly to ONE order without exposing raw
-- credentials or sharing full order history.
create table if not exists public.order_tracking_grants (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  token_hash text not null unique check (char_length(token_hash) = 64),
  purpose text not null default 'history' check (purpose in ('history', 'duplicate_recovery')),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_order_tracking_grants_order_id
  on public.order_tracking_grants(order_id);
create index if not exists idx_order_tracking_grants_expires_at
  on public.order_tracking_grants(expires_at);

-- 4. Rate-limiting table for recovery code / history lookups
create table if not exists public.order_recovery_attempts (
  id uuid primary key default gen_random_uuid(),
  ip_hash text not null check (char_length(ip_hash) = 64),
  succeeded boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_order_recovery_attempts_ip_time
  on public.order_recovery_attempts(ip_hash, created_at desc);

-- 5. Notification delivery log with DB-enforced deduplication
create table if not exists public.order_notifications (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  event_type text not null check (
    event_type in (
      'order_placed',
      'accepted',
      'rejected',
      'preparing',
      'ready',
      'out_for_delivery',
      'completed',
      'cancelled'
    )
  ),
  channel text not null default 'whatsapp' check (channel in ('whatsapp')),
  recipient_phone_masked text not null check (char_length(recipient_phone_masked) between 4 and 32),
  template_name text check (template_name is null or char_length(template_name) <= 120),
  status text not null check (status in ('pending', 'sent', 'skipped_unconfigured', 'failed')),
  provider text not null default 'meta_whatsapp' check (char_length(provider) between 2 and 60),
  provider_message_id text check (provider_message_id is null or char_length(provider_message_id) <= 200),
  error_message text check (error_message is null or char_length(error_message) <= 500),
  attempts integer not null default 1 check (attempts >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  sent_at timestamptz,
  unique (order_id, event_type, channel)
);

create index if not exists idx_order_notifications_order_id
  on public.order_notifications(order_id, created_at desc);

drop trigger if exists trg_order_notifications_updated_at on public.order_notifications;
create trigger trg_order_notifications_updated_at
  before update on public.order_notifications
  for each row execute function public.set_updated_at();

-- ============================================================================
-- Enable RLS & Strict Grants (Default Deny for anon/authenticated)
-- ============================================================================
alter table public.customer_order_vaults enable row level security;
alter table public.customer_vault_sessions enable row level security;
alter table public.customer_vault_orders enable row level security;
alter table public.order_tracking_grants enable row level security;
alter table public.order_recovery_attempts enable row level security;
alter table public.order_notifications enable row level security;

revoke all on public.customer_order_vaults,
  public.customer_vault_sessions,
  public.customer_vault_orders,
  public.order_tracking_grants,
  public.order_recovery_attempts,
  public.order_notifications
  from anon, authenticated;

-- Admins can read order notification delivery logs (honest WhatsApp status in dashboard)
grant select on public.order_notifications to authenticated;

drop policy if exists "Admins can read order notifications" on public.order_notifications;
create policy "Admins can read order notifications"
  on public.order_notifications for select
  to authenticated
  using ((select app_private.is_admin()));

-- ============================================================================
-- Atomic RPC 1: create_order_atomic
-- Inserts order + order_items + initial 'pending' timeline row + vault link
-- inside ONE PostgreSQL transaction so partial orders can never happen.
-- ============================================================================
create or replace function public.create_order_atomic(
  p_client_request_id uuid,
  p_idempotency_secret_hash text,
  p_customer_name text,
  p_customer_phone text,
  p_delivery_address text,
  p_fulfillment_type text,
  p_special_instructions text,
  p_subtotal numeric,
  p_total_amount numeric,
  p_free_treat_selected text,
  p_payment_method text,
  p_payment_status text,
  p_tracking_token_hash text,
  p_realtime_channel text,
  p_items jsonb,
  p_vault_id uuid default null,
  p_initial_note text default 'Order received — waiting for cafe confirmation.'
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
  v_item jsonb;
begin
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Order items must be a non-empty array' using errcode = '22023';
  end if;

  insert into public.orders (
    client_request_id,
    idempotency_secret_hash,
    customer_name,
    customer_phone,
    delivery_address,
    fulfillment_type,
    special_instructions,
    subtotal,
    total_amount,
    free_treat_selected,
    payment_method,
    payment_status,
    order_status,
    tracking_token_hash,
    realtime_channel
  ) values (
    p_client_request_id,
    p_idempotency_secret_hash,
    p_customer_name,
    p_customer_phone,
    p_delivery_address,
    p_fulfillment_type,
    p_special_instructions,
    p_subtotal,
    p_total_amount,
    p_free_treat_selected,
    p_payment_method,
    p_payment_status,
    'pending',
    p_tracking_token_hash,
    p_realtime_channel
  )
  returning * into v_order;

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    insert into public.order_items (
      order_id,
      product_id,
      variant_id,
      product_name,
      variant_label,
      extra_cheese,
      quantity,
      unit_price,
      subtotal
    ) values (
      v_order.id,
      nullif(v_item->>'product_id', '')::uuid,
      nullif(v_item->>'variant_id', '')::uuid,
      v_item->>'product_name',
      nullif(v_item->>'variant_label', ''),
      coalesce((v_item->>'extra_cheese')::boolean, false),
      (v_item->>'quantity')::integer,
      (v_item->>'unit_price')::numeric(10,2),
      (v_item->>'subtotal')::numeric(10,2)
    );
  end loop;

  insert into public.order_status_history (
    order_id,
    status,
    note
  ) values (
    v_order.id,
    'pending',
    coalesce(nullif(trim(p_initial_note), ''), 'Order received — waiting for cafe confirmation.')
  );

  if p_vault_id is not null then
    insert into public.customer_vault_orders (vault_id, order_id)
    values (p_vault_id, v_order.id)
    on conflict (vault_id, order_id) do nothing;
  end if;

  return jsonb_build_object(
    'id', v_order.id,
    'order_number', v_order.order_number,
    'subtotal', v_order.subtotal,
    'total_amount', v_order.total_amount,
    'payment_method', v_order.payment_method,
    'payment_status', v_order.payment_status,
    'order_status', v_order.order_status,
    'free_treat_selected', v_order.free_treat_selected,
    'fulfillment_type', v_order.fulfillment_type,
    'realtime_channel', v_order.realtime_channel,
    'created_at', v_order.created_at
  );
end;
$$;

revoke execute on function public.create_order_atomic(
  uuid, text, text, text, text, text, text, numeric, numeric, text, text, text, text, text, jsonb, uuid, text
) from public, anon, authenticated;
grant execute on function public.create_order_atomic(
  uuid, text, text, text, text, text, text, numeric, numeric, text, text, text, text, text, jsonb, uuid, text
) to service_role;

-- ============================================================================
-- Atomic RPC 2: admin_transition_order
-- Locks the order row FOR UPDATE, validates the transition state machine,
-- updates order_status / payment_status, and appends a non-duplicate
-- order_status_history entry atomically in ONE transaction.
-- ============================================================================
create or replace function public.admin_transition_order(
  p_order_id uuid,
  p_next_status text default null,
  p_next_payment_status text default null,
  p_note text default null,
  p_changed_by uuid default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
  v_next_status text := nullif(trim(coalesce(p_next_status, '')), '');
  v_next_payment text := nullif(trim(coalesce(p_next_payment_status, '')), '');
  v_status_changed boolean := false;
  v_payment_changed boolean := false;
  v_allowed text[];
  v_last_hist_status text;
  v_note text := nullif(left(trim(coalesce(p_note, '')), 300), '');
  v_hist_created_at timestamptz := null;
  v_default_note text;
begin
  if v_next_status is null and v_next_payment is null then
    raise exception 'Provide order_status and/or payment_status to update.' using errcode = '22023';
  end if;

  if v_next_status is not null and v_next_status not in (
    'pending', 'accepted', 'rejected', 'preparing', 'ready', 'out_for_delivery', 'completed', 'cancelled'
  ) then
    raise exception 'Invalid order_status value.' using errcode = '22023';
  end if;

  if v_next_payment is not null and v_next_payment not in ('unpaid', 'pending_verification', 'paid') then
    raise exception 'Invalid payment_status value.' using errcode = '22023';
  end if;

  -- Lock row to prevent concurrent transition races
  select * into v_order
  from public.orders
  where id = p_order_id
  for update;

  if not found then
    raise exception 'Order not found.' using errcode = 'P0002';
  end if;

  if v_next_status is not null and v_next_status <> v_order.order_status then
    v_allowed := case v_order.order_status
      when 'pending' then array['accepted', 'rejected', 'cancelled']
      when 'accepted' then array['preparing', 'ready', 'cancelled']
      when 'preparing' then array['ready', 'cancelled']
      when 'ready' then array['out_for_delivery', 'completed', 'cancelled']
      when 'out_for_delivery' then array['completed', 'cancelled']
      else array[]::text[]
    end;

    if not (v_next_status = any(v_allowed)) then
      raise exception 'Cannot change status from "%" to "%".', v_order.order_status, v_next_status
        using errcode = 'P0001';
    end if;

    if v_next_status = 'out_for_delivery' and v_order.fulfillment_type <> 'delivery' then
      raise exception 'Only delivery orders can be marked out for delivery.' using errcode = '22023';
    end if;

    v_status_changed := true;
  end if;

  if v_next_payment is not null and v_next_payment <> v_order.payment_status then
    v_payment_changed := true;
  end if;

  if not v_status_changed and not v_payment_changed then
    return jsonb_build_object(
      'unchanged', true,
      'status_changed', false,
      'payment_changed', false,
      'order_id', v_order.id,
      'order_number', v_order.order_number,
      'order_status', v_order.order_status,
      'payment_status', v_order.payment_status,
      'fulfillment_type', v_order.fulfillment_type,
      'realtime_channel', v_order.realtime_channel,
      'updated_at', v_order.updated_at
    );
  end if;

  update public.orders
  set
    order_status = case when v_status_changed then v_next_status else order_status end,
    payment_status = case when v_payment_changed then v_next_payment else payment_status end
  where id = v_order.id
  returning * into v_order;

  if v_status_changed then
    v_default_note := case v_order.order_status
      when 'accepted' then 'Order accepted by Mahaveer Cake & Cafe Hub.'
      when 'rejected' then 'Sorry, we could not accept this order right now.'
      when 'preparing' then 'Our kitchen is preparing your order fresh.'
      when 'ready' then case
        when v_order.fulfillment_type = 'delivery' then 'Your order is packed and ready for dispatch.'
        else 'Your order is ready for pickup at the counter!'
      end
      when 'out_for_delivery' then 'Your order is out for delivery.'
      when 'completed' then 'Order completed. Thank you for ordering from us!'
      when 'cancelled' then 'Order has been cancelled.'
      else 'Order status updated.'
    end;

    -- Prevent duplicate consecutive timeline entries
    select h.status into v_last_hist_status
    from public.order_status_history h
    where h.order_id = v_order.id
    order by h.created_at desc, h.id desc
    limit 1;

    if v_last_hist_status is distinct from v_order.order_status then
      insert into public.order_status_history (
        order_id,
        status,
        note,
        changed_by
      ) values (
        v_order.id,
        v_order.order_status,
        coalesce(v_note, v_default_note),
        p_changed_by
      )
      returning created_at into v_hist_created_at;
    end if;
  end if;

  return jsonb_build_object(
    'unchanged', false,
    'status_changed', v_status_changed,
    'payment_changed', v_payment_changed,
    'order_id', v_order.id,
    'order_number', v_order.order_number,
    'order_status', v_order.order_status,
    'payment_status', v_order.payment_status,
    'fulfillment_type', v_order.fulfillment_type,
    'customer_name', v_order.customer_name,
    'customer_phone', v_order.customer_phone,
    'total_amount', v_order.total_amount,
    'realtime_channel', v_order.realtime_channel,
    'history_note', case when v_status_changed then coalesce(v_note, v_default_note) else null end,
    'history_created_at', v_hist_created_at,
    'updated_at', v_order.updated_at
  );
end;
$$;

revoke execute on function public.admin_transition_order(uuid, text, text, text, uuid)
  from public, anon, authenticated;
grant execute on function public.admin_transition_order(uuid, text, text, text, uuid)
  to service_role;

-- ============================================================================
-- Maintenance helper: purge expired tracking grants & old rate-limit rows
-- ============================================================================
create or replace function public.cleanup_expired_tracking_grants()
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_deleted integer := 0;
begin
  delete from public.order_tracking_grants where expires_at < now();
  get diagnostics v_deleted = row_count;
  delete from public.order_recovery_attempts where created_at < now() - interval '24 hours';
  return v_deleted;
end;
$$;

revoke execute on function public.cleanup_expired_tracking_grants()
  from public, anon, authenticated;
grant execute on function public.cleanup_expired_tracking_grants()
  to service_role;
