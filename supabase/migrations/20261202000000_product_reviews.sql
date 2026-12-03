-- =====================================================================
-- Avaliações de produtos (compra verificada + moderação)
-- =====================================================================
-- Regras:
-- - Só avalia quem tem pedido ENTREGUE com o produto (compra verificada).
-- - Uma avaliação por cliente por produto; editar volta para 'pending'.
-- - Só aparece na loja depois de aprovada pelo admin.
-- - products.rating e "reviewsCount" são recalculados a partir das aprovadas.
-- Escritas só pelas RPCs abaixo (SECURITY DEFINER); o cliente não insere direto.
-- Requer public.is_admin() (20261129000000_harden_admin_access.sql).
-- Reversão: supabase/rollback/20261202000000_product_reviews.down.sql
-- =====================================================================

CREATE TABLE IF NOT EXISTS public.product_reviews (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id  UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  user_id     UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  order_id    UUID REFERENCES public.orders(id) ON DELETE SET NULL,
  rating      SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment     TEXT CHECK (comment IS NULL OR char_length(comment) <= 1000),
  author_name TEXT NOT NULL DEFAULT 'Cliente',
  status      TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (product_id, user_id)
);
CREATE INDEX IF NOT EXISTS product_reviews_product_status_idx
  ON public.product_reviews (product_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS product_reviews_pending_idx
  ON public.product_reviews (created_at) WHERE status = 'pending';

ALTER TABLE public.product_reviews ENABLE ROW LEVEL SECURITY;
REVOKE INSERT, UPDATE, DELETE ON public.product_reviews FROM anon, authenticated;
GRANT SELECT ON public.product_reviews TO anon, authenticated;

-- Leitura: aprovadas para todos; a própria (qualquer status); tudo para admin.
DROP POLICY IF EXISTS "Reviews readable" ON public.product_reviews;
CREATE POLICY "Reviews readable" ON public.product_reviews FOR SELECT
  USING (status = 'approved' OR user_id = auth.uid() OR public.is_admin());

-- Média e contagem no produto a partir das aprovadas.
CREATE OR REPLACE FUNCTION public.refresh_product_rating(p_product_id UUID) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE products p
     SET rating = COALESCE(s.avg_rating, 0),
         "reviewsCount" = COALESCE(s.total, 0)
    FROM (SELECT ROUND(AVG(rating)::numeric, 2) AS avg_rating, COUNT(*)::int AS total
            FROM product_reviews WHERE product_id = p_product_id AND status = 'approved') s
   WHERE p.id = p_product_id;
$$;
REVOKE ALL ON FUNCTION public.refresh_product_rating(UUID) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.product_reviews_after_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN PERFORM refresh_product_rating(OLD.product_id); END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') THEN PERFORM refresh_product_rating(NEW.product_id); END IF;
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS product_reviews_after_change ON public.product_reviews;
CREATE TRIGGER product_reviews_after_change
  AFTER INSERT OR UPDATE OR DELETE ON public.product_reviews
  FOR EACH ROW EXECUTE FUNCTION public.product_reviews_after_change();

-- Pedido entregue do cliente que contém o produto (ou NULL).
CREATE OR REPLACE FUNCTION public.delivered_order_for_product(p_user UUID, p_product_id UUID) RETURNS UUID
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT o.id FROM orders o JOIN order_items i ON i.order_id = o.id
   WHERE o.user_id = p_user AND o.status = 'delivered' AND i.product_id = p_product_id
   ORDER BY o.created_at DESC LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.delivered_order_for_product(UUID, UUID) FROM PUBLIC, anon, authenticated;

-- Situação do cliente logado para um produto: pode avaliar? já avaliou?
CREATE OR REPLACE FUNCTION public.my_review_status(p_product_id UUID)
RETURNS TABLE (eligible boolean, rating smallint, comment text, status text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.delivered_order_for_product(auth.uid(), p_product_id) IS NOT NULL,
         r.rating, r.comment, r.status
    FROM (SELECT 1) one
    LEFT JOIN product_reviews r ON r.product_id = p_product_id AND r.user_id = auth.uid()
   WHERE auth.uid() IS NOT NULL;
$$;

-- Cria ou edita a avaliação do cliente logado (volta para 'pending').
CREATE OR REPLACE FUNCTION public.submit_product_review(p_product_id UUID, p_rating INT, p_comment TEXT)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid     UUID := auth.uid();
  v_order   UUID;
  v_name    TEXT;
  v_comment TEXT := NULLIF(btrim(COALESCE(p_comment, '')), '');
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'UNAUTHENTICATED'; END IF;
  IF p_rating IS NULL OR p_rating < 1 OR p_rating > 5 THEN RAISE EXCEPTION 'INVALID_RATING'; END IF;
  IF v_comment IS NOT NULL AND char_length(v_comment) > 1000 THEN RAISE EXCEPTION 'COMMENT_TOO_LONG'; END IF;

  v_order := public.delivered_order_for_product(v_uid, p_product_id);
  IF v_order IS NULL THEN RAISE EXCEPTION 'NOT_ELIGIBLE'; END IF;

  -- Só o primeiro nome, por privacidade.
  SELECT NULLIF(split_part(btrim(COALESCE(u.raw_user_meta_data ->> 'name', '')), ' ', 1), '')
    INTO v_name FROM auth.users u WHERE u.id = v_uid;

  INSERT INTO product_reviews (product_id, user_id, order_id, rating, comment, author_name, status)
  VALUES (p_product_id, v_uid, v_order, p_rating, v_comment, COALESCE(left(v_name, 40), 'Cliente'), 'pending')
  ON CONFLICT (product_id, user_id) DO UPDATE
     SET rating = EXCLUDED.rating, comment = EXCLUDED.comment, order_id = EXCLUDED.order_id,
         author_name = EXCLUDED.author_name, status = 'pending', updated_at = now();
  RETURN 'pending';
END $$;

-- Moderação (somente admin).
CREATE OR REPLACE FUNCTION public.moderate_product_review(p_review_id UUID, p_status TEXT) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF p_status NOT IN ('approved', 'rejected') THEN RAISE EXCEPTION 'INVALID_STATUS'; END IF;
  UPDATE product_reviews SET status = p_status, updated_at = now() WHERE id = p_review_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'REVIEW_NOT_FOUND'; END IF;
END $$;

REVOKE ALL ON FUNCTION public.my_review_status(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.submit_product_review(UUID, INT, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.moderate_product_review(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_review_status(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.submit_product_review(UUID, INT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.moderate_product_review(UUID, TEXT) TO authenticated;

-- Os produtos começam sem avaliações reais (o valor fixo 5.00 sai daqui).
UPDATE public.products SET rating = 0, "reviewsCount" = 0
 WHERE id NOT IN (SELECT DISTINCT product_id FROM public.product_reviews);
