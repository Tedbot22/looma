-- A second picture per banner for phone screens. Empty means phones use the main image.
alter table public.hero_banners add column if not exists mobile_image_url text;
