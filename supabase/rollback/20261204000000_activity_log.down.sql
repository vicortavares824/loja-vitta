-- Reverte 20261204000000_activity_log.sql
DROP TRIGGER IF EXISTS log_products ON public.products;
DROP TRIGGER IF EXISTS log_orders ON public.orders;
DO $$
BEGIN
  IF to_regclass('public.coupons') IS NOT NULL THEN DROP TRIGGER IF EXISTS log_coupons ON public.coupons; END IF;
  IF to_regclass('public.store_settings') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS log_store_settings ON public.store_settings;
  END IF;
END $$;
DROP FUNCTION IF EXISTS public.log_row_change();
DROP TABLE IF EXISTS public.activity_log;
