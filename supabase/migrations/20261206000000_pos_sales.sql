-- =====================================================================
-- PDV (venda presencial): feira ou loja física usando o mesmo estoque
-- do site e do Mercado Livre.
-- =====================================================================
-- create_pos_sale é chamada pelo painel admin (src/services/posService.ts)
-- com o cliente Supabase do próprio admin. Ela:
--   * exige public.is_admin();
--   * trava os produtos (FOR UPDATE em ordem de id, como o checkout do site);
--   * confere o estoque (INSUFFICIENT_STOCK com detalhe em JSON);
--   * baixa o estoque e cria o pedido já pago (status 'processing'),
--     com os itens pelo preço atual do produto, não pelo valor enviado.
-- O pedido usa shippingAddress 'Venda presencial' e o e-mail do admin
-- (orders."customerEmail" é NOT NULL e a venda de balcão não tem e-mail).
-- Os triggers do log de atividades (20261204000000_activity_log.sql)
-- registram a baixa de estoque em products automaticamente.
-- Reversão: supabase/rollback/20261206000000_pos_sales.down.sql
-- =====================================================================

CREATE OR REPLACE FUNCTION public.create_pos_sale(
  p_items jsonb,            -- [{ "product_id": uuid, "quantity": int, "color": text, "size": text }]
  p_payment text,           -- 'cash' | 'pix_pos' | 'card_pos'
  p_customer_name text,
  p_discount numeric
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_admin uuid := auth.uid();
  v_email text;
  v_name text;
  v_discount numeric := COALESCE(p_discount, 0);
  v_subtotal numeric;
  v_short jsonb;
  v_requested int;
  v_found int;
  v_order_id uuid;
BEGIN
  IF v_admin IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  IF p_payment IS NULL OR p_payment NOT IN ('cash', 'pix_pos', 'card_pos') THEN
    RAISE EXCEPTION 'INVALID_PAYMENT';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array'
     OR jsonb_array_length(p_items) = 0 OR jsonb_array_length(p_items) > 100 THEN
    RAISE EXCEPTION 'INVALID_ITEMS';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_items) i
     WHERE jsonb_typeof(i->'quantity') IS DISTINCT FROM 'number'
        -- CASE garante que o cast só roda depois da regex (OR não tem ordem garantida)
        OR CASE WHEN (i->>'quantity') ~ '^[0-9]{1,4}$' THEN (i->>'quantity')::int < 1 ELSE true END
        OR COALESCE((i->>'product_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$', true)
  ) THEN
    RAISE EXCEPTION 'INVALID_ITEMS';
  END IF;

  -- trava os produtos em ordem de id (mesma ordem do checkout: evita deadlock)
  PERFORM 1 FROM products
   WHERE id IN (SELECT (i->>'product_id')::uuid FROM jsonb_array_elements(p_items) i)
   ORDER BY id FOR UPDATE;

  SELECT count(DISTINCT (i->>'product_id')::uuid) INTO v_requested FROM jsonb_array_elements(p_items) i;
  SELECT count(*) INTO v_found
    FROM products WHERE id IN (SELECT (i->>'product_id')::uuid FROM jsonb_array_elements(p_items) i);
  IF v_found <> v_requested THEN
    RAISE EXCEPTION 'PRODUCT_NOT_FOUND';
  END IF;

  -- estoque por produto (soma das variantes do mesmo produto)
  SELECT jsonb_agg(jsonb_build_object('productId', t.pid, 'name', t.pname, 'requested', t.qty, 'available', t.avail))
    INTO v_short
    FROM (SELECT p.id AS pid, p.name AS pname, sum((i->>'quantity')::int) AS qty,
                 CASE WHEN COALESCE(p."inStock", false) THEN COALESCE(p."stockCount", 0) ELSE 0 END AS avail
            FROM jsonb_array_elements(p_items) i JOIN products p ON p.id = (i->>'product_id')::uuid
           GROUP BY p.id, p.name, p."inStock", p."stockCount") t
   WHERE t.avail < t.qty;
  IF v_short IS NOT NULL THEN
    RAISE EXCEPTION 'INSUFFICIENT_STOCK' USING DETAIL = v_short::text;
  END IF;

  -- valores calculados no servidor pelo preço atual
  SELECT COALESCE(sum(ROUND(p.price * (i->>'quantity')::int, 2)), 0) INTO v_subtotal
    FROM jsonb_array_elements(p_items) i JOIN products p ON p.id = (i->>'product_id')::uuid;
  v_discount := ROUND(v_discount, 2);
  IF v_discount < 0 OR v_discount > v_subtotal THEN
    RAISE EXCEPTION 'INVALID_DISCOUNT';
  END IF;

  -- baixa atômica; inStock cai para falso quando chega a zero
  UPDATE products p SET "stockCount" = p."stockCount" - t.qty,
                        "inStock"    = (p."stockCount" - t.qty) > 0
    FROM (SELECT (i->>'product_id')::uuid AS pid, sum((i->>'quantity')::int) AS qty
            FROM jsonb_array_elements(p_items) i GROUP BY 1) t
   WHERE p.id = t.pid;

  SELECT email INTO v_email FROM auth.users WHERE id = v_admin;
  v_name := NULLIF(left(btrim(COALESCE(p_customer_name, '')), 120), '');

  INSERT INTO orders (user_id, "customerName", "customerEmail", "totalAmount", status, "paymentMethod",
                      "shippingAddress", "subtotalAmount", "discountAmount", "shippingAmount", paid_at)
  VALUES (v_admin, COALESCE(v_name, 'Cliente balcão'), COALESCE(v_email, ''), v_subtotal - v_discount,
          'processing', p_payment, 'Venda presencial', v_subtotal, v_discount, 0, now())
  RETURNING id INTO v_order_id;

  INSERT INTO order_items (order_id, product_id, "productName", price, quantity, "selectedColor", "selectedSize", image)
  SELECT v_order_id, p.id, p.name, p.price, (i->>'quantity')::int,
         COALESCE(left(i->>'color', 60), ''), COALESCE(left(i->>'size', 20), ''),
         COALESCE(p.images->>0, '')
    FROM jsonb_array_elements(p_items) i JOIN products p ON p.id = (i->>'product_id')::uuid;

  RETURN v_order_id;
END $$;

REVOKE ALL ON FUNCTION public.create_pos_sale(jsonb, text, text, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_pos_sale(jsonb, text, text, numeric) TO authenticated, service_role;
