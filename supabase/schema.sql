-- =====================================================================
-- SAPAPSUPAP.STORE — Supabase PostgreSQL Schema (Optional Upgrade)
-- =====================================================================
-- Run this SQL in Supabase SQL Editor, then add these two env vars
-- to Vercel Project Settings -> Environment Variables:
--   1. SUPABASE_URL              (e.g. https://xxxxx.supabase.co)
--   2. SUPABASE_SERVICE_ROLE_KEY (service_role secret key, encrypted)
-- The app automatically switches from Private Vercel Blob to Supabase!
-- =====================================================================

create table if not exists public.customers (
  phone text primary key,
  name text not null,
  address text not null,
  ig_handle text,
  order_count integer not null default 0,
  last_order_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.web_orders (
  order_id text primary key,
  status text not null,
  payment_method text not null default 'web_qr',
  customer_phone text not null references public.customers(phone) on update cascade,
  customer jsonb not null,
  items jsonb not null,
  subtotal integer not null,
  shipping_fee integer not null default 40,
  grand_total integer not null,
  qr_mode text not null default 'dynamic',
  slip jsonb,
  telegram_notified_at timestamptz,
  telegram_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_web_orders_created_at on public.web_orders (created_at desc);
create index if not exists idx_web_orders_phone on public.web_orders (customer_phone);

create table if not exists public.used_slips (
  slip_key text primary key,
  sending_bank_code text not null,
  trans_ref text not null,
  order_id text not null,
  amount integer not null,
  used_at timestamptz not null default now()
);

create table if not exists public.web_stock_locks (
  product_id text primary key,
  code text not null,
  status text not null check (status in ('reserved', 'sold')),
  order_id text not null,
  reason text not null,
  locked_at timestamptz not null default now()
);

-- Enable Row Level Security (block all public/anon access; only server service_role can read/write)
alter table public.customers enable row level security;
alter table public.web_orders enable row level security;
alter table public.used_slips enable row level security;
alter table public.web_stock_locks enable row level security;
