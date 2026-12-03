-- =====================================================================
-- Configurações da loja e cupons editáveis pelo admin (sem deploy)
-- =====================================================================
-- store_settings: uma linha; leitura pública (a sacola mostra a barra de frete grátis),
--   edição só admin. free_shipping_threshold_cents NULL = frete grátis desligado.
-- coupons: só admin lê/edita pelo painel; o checkout lê com a service role.
-- Sem esta migração o servidor usa os valores de api/_lib/config (nada quebra).
-- Requer public.is_admin() (20261129000000_harden_admin_access.sql).
-- Reversão: supabase/rollback/20261203000000_store_settings.down.sql
-- =====================================================================

CREATE TABLE IF NOT EXISTS public.store_settings (
  id                            SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  free_shipping_threshold_cents INTEGER CHECK (free_shipping_threshold_cents IS NULL OR free_shipping_threshold_cents >= 0),
  updated_at                    TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO public.store_settings (id, free_shipping_threshold_cents)
VALUES (1, 150000) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.coupons (
  code                TEXT PRIMARY KEY CHECK (code ~ '^[A-Z0-9_-]{3,32}$'),
  kind                TEXT NOT NULL CHECK (kind IN ('percent', 'fixed', 'free_shipping')),
  percent_bps         INTEGER CHECK (percent_bps IS NULL OR percent_bps BETWEEN 1 AND 10000),
  fixed_cents         INTEGER CHECK (fixed_cents IS NULL OR fixed_cents > 0),
  first_purchase_only BOOLEAN NOT NULL DEFAULT false,
  min_subtotal_cents  INTEGER CHECK (min_subtotal_cents IS NULL OR min_subtotal_cents >= 0),
  expires_at          TIMESTAMPTZ,
  active              BOOLEAN NOT NULL DEFAULT true,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT coupons_value_matches_kind CHECK (
    (kind = 'percent' AND percent_bps IS NOT NULL) OR
    (kind = 'fixed' AND fixed_cents IS NOT NULL) OR
    (kind = 'free_shipping')
  )
);

ALTER TABLE public.store_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coupons ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.store_settings, public.coupons FROM anon, authenticated;
GRANT SELECT ON public.store_settings TO anon, authenticated;
GRANT UPDATE (free_shipping_threshold_cents, updated_at) ON public.store_settings TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.coupons TO authenticated;

DROP POLICY IF EXISTS "Settings readable" ON public.store_settings;
CREATE POLICY "Settings readable" ON public.store_settings FOR SELECT USING (true);
DROP POLICY IF EXISTS "Admins update settings" ON public.store_settings;
CREATE POLICY "Admins update settings" ON public.store_settings FOR UPDATE TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Admins manage coupons" ON public.coupons;
CREATE POLICY "Admins manage coupons" ON public.coupons FOR ALL TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());
