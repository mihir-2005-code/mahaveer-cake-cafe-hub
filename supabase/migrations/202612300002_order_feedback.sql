-- ============================================================================
-- Mahaveer Cake & Cafe Hub — Private Post-Delivery Order Feedback
-- Security:
--   - RLS enabled immediately.
--   - ZERO anon / public SELECT or INSERT access.
--   - Feedback is submitted ONLY via the token-verified `submit-feedback`
--     Edge Function (only for completed orders, max 1 submission per order).
--   - Feedback is readable ONLY by explicitly authorized admins via
--     app_private.is_admin(), and NEVER displayed on the public website.
-- ============================================================================

create table if not exists public.order_feedback (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references public.orders(id) on delete cascade,
  rating smallint not null check (rating between 1 and 5),
  comment text not null default '' check (char_length(comment) <= 1000),
  created_at timestamptz not null default now()
);

create index if not exists idx_order_feedback_created_at
  on public.order_feedback(created_at desc);

create index if not exists idx_order_feedback_rating
  on public.order_feedback(rating);

alter table public.order_feedback enable row level security;

revoke all on public.order_feedback from anon, authenticated;
grant select on public.order_feedback to authenticated;

drop policy if exists "Admins can read order feedback" on public.order_feedback;
create policy "Admins can read order feedback"
  on public.order_feedback for select
  to authenticated
  using ((select app_private.is_admin()));
