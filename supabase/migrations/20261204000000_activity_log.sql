-- =====================================================================
-- Log de atividades: quem mudou preço, estoque, status de pedido, cupons e configurações
-- =====================================================================
-- Triggers gravam só as colunas que mudaram ({campo: {old, new}}). actor_id é o
-- usuário logado (admin no painel); NULL = sistema (checkout, webhook, cron).
-- Só admin lê (is_admin()); ninguém escreve direto. Triggers só são criados
-- nas tabelas que existirem.
-- Reversão: supabase/rollback/20261204000000_activity_log.down.sql
-- =====================================================================

CREATE TABLE IF NOT EXISTS public.activity_log (
  id         BIGSERIAL PRIMARY KEY,
  table_name TEXT NOT NULL,
  record_id  TEXT NOT NULL,
  action     TEXT NOT NULL CHECK (action IN ('insert', 'update', 'delete')),
  actor_id   UUID,
  changes    JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS activity_log_created_idx ON public.activity_log (created_at DESC);
CREATE INDEX IF NOT EXISTS activity_log_table_idx ON public.activity_log (table_name, created_at DESC);

ALTER TABLE public.activity_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.activity_log FROM anon, authenticated;
GRANT SELECT ON public.activity_log TO authenticated;
DROP POLICY IF EXISTS "Admins read activity" ON public.activity_log;
CREATE POLICY "Admins read activity" ON public.activity_log FOR SELECT TO authenticated
  USING (public.is_admin());

-- TG_ARGV[0] = coluna de id; TG_ARGV[1..] = colunas acompanhadas.
CREATE OR REPLACE FUNCTION public.log_row_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_old    JSONB := CASE WHEN TG_OP <> 'INSERT' THEN to_jsonb(OLD) ELSE '{}'::jsonb END;
  v_new    JSONB := CASE WHEN TG_OP <> 'DELETE' THEN to_jsonb(NEW) ELSE '{}'::jsonb END;
  v_id     TEXT  := COALESCE(v_new ->> TG_ARGV[0], v_old ->> TG_ARGV[0]);
  v_change JSONB := '{}'::jsonb;
  i        INT;
  col      TEXT;
BEGIN
  FOR i IN 1 .. TG_NARGS - 1 LOOP
    col := TG_ARGV[i];
    IF (v_old -> col) IS DISTINCT FROM (v_new -> col) THEN
      v_change := v_change || jsonb_build_object(col, jsonb_build_object('old', v_old -> col, 'new', v_new -> col));
    END IF;
  END LOOP;
  IF TG_OP = 'UPDATE' AND v_change = '{}'::jsonb THEN RETURN NULL; END IF;

  INSERT INTO activity_log (table_name, record_id, action, actor_id, changes)
  VALUES (TG_TABLE_NAME, v_id, lower(TG_OP), auth.uid(), v_change);
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.log_row_change() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF to_regclass('public.products') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS log_products ON public.products;
    CREATE TRIGGER log_products AFTER INSERT OR UPDATE OR DELETE ON public.products
      FOR EACH ROW EXECUTE FUNCTION public.log_row_change('id', 'name', 'price', 'stockCount', 'inStock');
  END IF;
  IF to_regclass('public.orders') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS log_orders ON public.orders;
    CREATE TRIGGER log_orders AFTER UPDATE ON public.orders
      FOR EACH ROW EXECUTE FUNCTION public.log_row_change('id', 'status', 'tracking_code', 'cancel_reason');
  END IF;
  IF to_regclass('public.coupons') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS log_coupons ON public.coupons;
    CREATE TRIGGER log_coupons AFTER INSERT OR UPDATE OR DELETE ON public.coupons
      FOR EACH ROW EXECUTE FUNCTION public.log_row_change('code', 'kind', 'percent_bps', 'fixed_cents', 'min_subtotal_cents', 'expires_at', 'active');
  END IF;
  IF to_regclass('public.store_settings') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS log_store_settings ON public.store_settings;
    CREATE TRIGGER log_store_settings AFTER UPDATE ON public.store_settings
      FOR EACH ROW EXECUTE FUNCTION public.log_row_change('id', 'free_shipping_threshold_cents');
  END IF;
END $$;
