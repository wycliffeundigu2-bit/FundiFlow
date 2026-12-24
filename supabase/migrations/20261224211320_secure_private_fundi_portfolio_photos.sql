update storage.buckets set public = false where id = 'fundi-portfolio';

drop policy if exists "Business owners view portfolio photos" on storage.objects;
create policy "Business owners view portfolio photos"
on storage.objects for select to authenticated
using (
  bucket_id = 'fundi-portfolio'
  and exists (
    select 1 from public.businesses b
    where b.id::text = (storage.foldername(name))[1]
      and b.owner_id = (select auth.uid())
  )
);
