-- =====================================================================
-- Mercado Livre (fase 1): conta conectada, anúncios vinculados e vendas
-- =====================================================================
-- Tudo aqui é acessado só pela API (service role). RLS ligado sem políticas e
-- privilégios revogados: tokens do Mercado Livre nunca chegam ao navegador.
-- Reversão: supabase/rollback/20261130000000_mercadolivre.down.sql
-- =====================================================================

-- 1. Conta conectada (uma só por loja)
CREATE TABLE IF NOT EXISTS public.ml_account (
  id            SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  ml_user_id    BIGINT NOT NULL,
  nickname      TEXT,
  access_token  TEXT NOT NULL,
  refresh_token TEXT NOT NULL,
  expires_at    TIMESTAMPTZ NOT NULL,
  connected_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. State do OAuth (anti-CSRF), válido por pouco tempo
CREATE TABLE IF NOT EXISTS public.ml_oauth_states (
  state      TEXT PRIMARY KEY,
  admin_id   UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 3. Anúncio do Mercado Livre vinculado a um produto da loja
CREATE TABLE IF NOT EXISTS public.ml_listings (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id      UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  ml_item_id      TEXT NOT NULL UNIQUE CHECK (ml_item_id ~ '^MLB[0-9]+$'),
  title           TEXT,
  permalink       TEXT,
  ml_status       TEXT,
  last_synced_at  TIMESTAMPTZ,
  last_sync_error TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ml_listings_product_idx ON public.ml_listings (product_id);

-- 4. Vendas do Mercado Livre já refletidas no estoque (idempotência do webhook)
CREATE TABLE IF NOT EXISTS public.ml_orders (
  ml_order_id  BIGINT PRIMARY KEY,
  status       TEXT NOT NULL,
  items        JSONB NOT NULL,   -- [{ "product_id": uuid, "quantity": int }]
  total        NUMERIC(12,2),
  applied_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  reverted_at  TIMESTAMPTZ
);

ALTER TABLE public.ml_account      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ml_oauth_states ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ml_listings     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ml_orders       ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ml_account, public.ml_oauth_states, public.ml_listings, public.ml_orders
  FROM anon, authenticated;

-- 5. Baixa o estoque de uma venda paga do ML uma única vez (ON CONFLICT = já aplicada ou
--    já cancelada). Nunca deixa o estoque negativo e grava em `items` só o que de fato
--    baixou, para a devolução não criar estoque fantasma. Retorna true se aplicou agora.
CREATE OR REPLACE FUNCTION public.apply_ml_order_stock(
  p_ml_order_id BIGINT, p_status TEXT, p_items JSONB, p_total NUMERIC
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_inserted int;
  v_applied  JSONB := '[]'::jsonb;
  r          RECORD;
  v_take     int;
BEGIN
  INSERT INTO ml_orders (ml_order_id, status, items, total)
  VALUES (p_ml_order_id, p_status, '[]'::jsonb, p_total)
  ON CONFLICT (ml_order_id) DO NOTHING;
  GET DIAGNOSTICS v_inserted = ROW_COUNT;
  IF v_inserted = 0 THEN RETURN false; END IF;

  FOR r IN
    SELECT (i->>'product_id')::uuid AS pid, sum((i->>'quantity')::int) AS qty
      FROM jsonb_array_elements(p_items) i GROUP BY 1 ORDER BY 1
  LOOP
    SELECT LEAST(GREATEST(COALESCE("stockCount", 0), 0), r.qty) INTO v_take
      FROM products WHERE id = r.pid FOR UPDATE;
    IF v_take IS NULL OR v_take <= 0 THEN CONTINUE; END IF;
    UPDATE products
       SET "stockCount" = COALESCE("stockCount", 0) - v_take,
           "inStock"    = COALESCE("stockCount", 0) - v_take > 0
     WHERE id = r.pid;
    v_applied := v_applied || jsonb_build_object('product_id', r.pid, 'quantity', v_take);
  END LOOP;

  UPDATE ml_orders SET items = v_applied WHERE ml_order_id = p_ml_order_id;
  RETURN true;
END $$;

-- 6. Devolve o estoque de uma venda do ML cancelada depois de aplicada (uma única vez).
--    Cancelamento que chega antes da venda paga grava uma "lápide" (reverted_at preenchido,
--    sem itens): a notificação de pago que chegar depois cai no ON CONFLICT e não baixa nada.
CREATE OR REPLACE FUNCTION public.revert_ml_order_stock(p_ml_order_id BIGINT, p_status TEXT)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_items JSONB;
BEGIN
  UPDATE ml_orders SET reverted_at = now(), status = p_status
   WHERE ml_order_id = p_ml_order_id AND reverted_at IS NULL
  RETURNING items INTO v_items;
  IF v_items IS NULL THEN
    INSERT INTO ml_orders (ml_order_id, status, items, reverted_at)
    VALUES (p_ml_order_id, p_status, '[]'::jsonb, now())
    ON CONFLICT (ml_order_id) DO NOTHING;
    RETURN false;
  END IF;

  UPDATE products p
     SET "stockCount" = COALESCE(p."stockCount", 0) + t.qty, "inStock" = true
    FROM (SELECT (i->>'product_id')::uuid AS pid, sum((i->>'quantity')::int) AS qty
            FROM jsonb_array_elements(v_items) i GROUP BY 1) t
   WHERE p.id = t.pid;
  RETURN true;
END $$;

REVOKE ALL ON FUNCTION public.apply_ml_order_stock(BIGINT, TEXT, JSONB, NUMERIC) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.revert_ml_order_stock(BIGINT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_ml_order_stock(BIGINT, TEXT, JSONB, NUMERIC) TO service_role;
GRANT EXECUTE ON FUNCTION public.revert_ml_order_stock(BIGINT, TEXT) TO service_role;
