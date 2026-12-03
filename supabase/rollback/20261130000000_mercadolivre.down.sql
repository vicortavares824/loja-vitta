-- Reverte 20261130000000_mercadolivre.sql
DROP FUNCTION IF EXISTS public.revert_ml_order_stock(BIGINT, TEXT);
DROP FUNCTION IF EXISTS public.apply_ml_order_stock(BIGINT, TEXT, JSONB, NUMERIC);
DROP TABLE IF EXISTS public.ml_orders;
DROP TABLE IF EXISTS public.ml_listings;
DROP TABLE IF EXISTS public.ml_oauth_states;
DROP TABLE IF EXISTS public.ml_account;
