-- Reverte 20261202000000_product_reviews.sql (rating/"reviewsCount" ficam como estiverem)
DROP FUNCTION IF EXISTS public.moderate_product_review(UUID, TEXT);
DROP FUNCTION IF EXISTS public.submit_product_review(UUID, INT, TEXT);
DROP FUNCTION IF EXISTS public.my_review_status(UUID);
DROP TRIGGER IF EXISTS product_reviews_after_change ON public.product_reviews;
DROP FUNCTION IF EXISTS public.product_reviews_after_change();
DROP FUNCTION IF EXISTS public.delivered_order_for_product(UUID, UUID);
DROP FUNCTION IF EXISTS public.refresh_product_rating(UUID);
DROP TABLE IF EXISTS public.product_reviews;
