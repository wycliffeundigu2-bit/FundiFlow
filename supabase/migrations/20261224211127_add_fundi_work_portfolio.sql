create table if not exists public.portfolio_items (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  project_id uuid null references public.projects(id) on delete set null,
  title text not null check (length(btrim(title)) between 2 and 120),
  description text null check (description is null or length(description) <= 1200),
  category text not null default 'General' check (length(category) between 2 and 60),
  image_paths text[] not null default '{}',
  published boolean not null default true,
  display_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint portfolio_items_images_count check (cardinality(image_paths) between 1 and 6)
);

create index if not exists portfolio_items_business_published_idx
  on public.portfolio_items (business_id, published, display_order, created_at desc);

alter table public.portfolio_items enable row level security;

drop policy if exists "Owners manage their portfolio items" on public.portfolio_items;
create policy "Owners manage their portfolio items"
on public.portfolio_items for all to authenticated
using (exists (select 1 from public.businesses b where b.id = portfolio_items.business_id and b.owner_id = (select auth.uid())))
with check (exists (select 1 from public.businesses b where b.id = portfolio_items.business_id and b.owner_id = (select auth.uid())));

grant select, insert, update, delete on public.portfolio_items to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('fundi-portfolio', 'fundi-portfolio', true, 8388608, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Business owners upload portfolio photos" on storage.objects;
create policy "Business owners upload portfolio photos" on storage.objects for insert to authenticated
with check (bucket_id = 'fundi-portfolio' and exists (select 1 from public.businesses b where b.id::text = (storage.foldername(name))[1] and b.owner_id = (select auth.uid())));

drop policy if exists "Business owners delete portfolio photos" on storage.objects;
create policy "Business owners delete portfolio photos" on storage.objects for delete to authenticated
using (bucket_id = 'fundi-portfolio' and exists (select 1 from public.businesses b where b.id::text = (storage.foldername(name))[1] and b.owner_id = (select auth.uid())));

drop policy if exists "Business owners update portfolio photos" on storage.objects;
create policy "Business owners update portfolio photos" on storage.objects for update to authenticated
using (bucket_id = 'fundi-portfolio' and exists (select 1 from public.businesses b where b.id::text = (storage.foldername(name))[1] and b.owner_id = (select auth.uid())))
with check (bucket_id = 'fundi-portfolio' and exists (select 1 from public.businesses b where b.id::text = (storage.foldername(name))[1] and b.owner_id = (select auth.uid())));
