-- =====================================================================
-- E-mails de pedido enviados (idempotência: um por evento por pedido)
-- =====================================================================
-- Só a API (service role) usa. Sem esta tabela a API não envia nada.
-- Reversão: supabase/rollback/20261205000000_order_notifications.down.sql
-- =====================================================================
CREATE TABLE IF NOT EXISTS public.order_notifications (
  order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  kind     TEXT NOT NULL CHECK (kind IN ('paid', 'shipped', 'delivered', 'cancelled')),
  sent_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (order_id, kind)
);
ALTER TABLE public.order_notifications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.order_notifications FROM anon, authenticated;
