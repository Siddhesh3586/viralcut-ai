-- VIRALCUT AI — Supabase schema (Phase 2: auth, credits, saved projects)
-- Run this in the Supabase SQL editor. RLS keeps users on their own data.

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text,
  role text not null default 'user' check (role in ('user', 'admin')),
  credits integer not null default 50 check (credits >= 0),
  created_at timestamptz not null default now()
);

create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  source_url text not null,
  title text,
  thumbnail_url text,
  status text not null default 'queued'
    check (status in ('queued', 'processing', 'ready', 'error')),
  settings jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.videos (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  storage_path text,
  duration_seconds integer,
  created_at timestamptz not null default now()
);

create table if not exists public.clips (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  title text,
  description text,
  viral_score integer check (viral_score between 0 and 100),
  start_seconds numeric,
  end_seconds numeric,
  storage_path text,
  download_url text,
  created_at timestamptz not null default now()
);

create table if not exists public.processing_jobs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  provider text not null default 'klap',
  provider_task_id text,
  provider_folder_id text,
  status text not null default 'queued'
    check (status in ('queued', 'processing', 'ready', 'error')),
  error_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  plan text not null check (plan in ('starter', 'growth', 'pro')),
  status text not null default 'active',
  current_period_end timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.credit_transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  amount integer not null,
  reason text not null,
  project_id uuid references public.projects (id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.user_settings (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  default_language text not null default 'en',
  default_caption_style text not null default 'bold',
  updated_at timestamptz not null default now()
);

create index if not exists projects_user_idx on public.projects (user_id, created_at desc);
create index if not exists clips_project_idx on public.clips (project_id);
create index if not exists clips_user_idx on public.clips (user_id, created_at desc);
create index if not exists jobs_project_idx on public.processing_jobs (project_id);

alter table public.profiles enable row level security;
alter table public.projects enable row level security;
alter table public.videos enable row level security;
alter table public.clips enable row level security;
alter table public.processing_jobs enable row level security;
alter table public.subscriptions enable row level security;
alter table public.credit_transactions enable row level security;
alter table public.user_settings enable row level security;

-- Users can read/update only their own rows. Admin access goes through the
-- backend service-role key after server-side role verification — never
-- through the frontend.
create policy "own profile" on public.profiles
  for all using (auth.uid() = id) with check (auth.uid() = id);
create policy "own projects" on public.projects
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own clips" on public.clips
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own settings" on public.user_settings
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own subscriptions read" on public.subscriptions
  for select using (auth.uid() = user_id);
create policy "own credit history read" on public.credit_transactions
  for select using (auth.uid() = user_id);
