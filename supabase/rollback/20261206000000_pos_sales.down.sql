-- Reverte 20261206000000_pos_sales.sql
-- Os pedidos já criados pelo PDV permanecem em orders (shippingAddress 'Venda presencial').
DROP FUNCTION IF EXISTS public.create_pos_sale(jsonb, text, text, numeric);
