-- Public business logos are branding assets, not private customer documents.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('fundi-document-branding', 'fundi-document-branding', true, 2097152,
        ARRAY['image/jpeg','image/png','image/webp'])
ON CONFLICT (id) DO UPDATE SET
  public = true,
  file_size_limit = 2097152,
  allowed_mime_types = ARRAY['image/jpeg','image/png','image/webp'];

DROP POLICY IF EXISTS "Business owners upload document logos" ON storage.objects;
CREATE POLICY "Business owners upload document logos"
ON storage.objects FOR INSERT TO authenticated
WITH CHECK (
  bucket_id = 'fundi-document-branding'
  AND EXISTS (
    SELECT 1 FROM public.businesses b
    WHERE b.id::text = split_part(name, '/', 1)
      AND b.owner_id = (SELECT auth.uid())
  )
);

DROP POLICY IF EXISTS "Business owners update document logos" ON storage.objects;
CREATE POLICY "Business owners update document logos"
ON storage.objects FOR UPDATE TO authenticated
USING (
  bucket_id = 'fundi-document-branding'
  AND EXISTS (
    SELECT 1 FROM public.businesses b
    WHERE b.id::text = split_part(name, '/', 1)
      AND b.owner_id = (SELECT auth.uid())
  )
)
WITH CHECK (
  bucket_id = 'fundi-document-branding'
  AND EXISTS (
    SELECT 1 FROM public.businesses b
    WHERE b.id::text = split_part(name, '/', 1)
      AND b.owner_id = (SELECT auth.uid())
  )
);

DROP POLICY IF EXISTS "Business owners delete document logos" ON storage.objects;
CREATE POLICY "Business owners delete document logos"
ON storage.objects FOR DELETE TO authenticated
USING (
  bucket_id = 'fundi-document-branding'
  AND EXISTS (
    SELECT 1 FROM public.businesses b
    WHERE b.id::text = split_part(name, '/', 1)
      AND b.owner_id = (SELECT auth.uid())
  )
);
