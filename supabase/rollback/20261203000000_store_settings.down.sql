-- Reverte 20261203000000_store_settings.sql (o servidor volta a usar api/_lib/config)
DROP TABLE IF EXISTS public.coupons;
DROP TABLE IF EXISTS public.store_settings;
