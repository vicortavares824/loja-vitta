import { useEffect } from 'react';
import type { Product } from '../types/ecommerce';
import { applyPageMeta, restorePageMeta, setJsonLd } from './seo';

export const PRODUCT_PARAM = 'p';
const JSON_LD_ID = 'product-jsonld';
const BRAND = 'VITTA BASICS';

/** Link próprio da peça: abre o catálogo já com o produto aberto. */
export function productUrl(id: string | number, origin = window.location.origin): string {
  return `${origin}/products?${PRODUCT_PARAM}=${encodeURIComponent(String(id))}`;
}

/** Dados estruturados (schema.org Product) para o Google mostrar preço, estoque e estrelas. */
export function productJsonLd(product: Product, url: string): object {
  const inStock = product.inStock !== false && product.stockCount !== 0;
  return {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: product.name,
    description: product.description || product.name,
    image: (product.images ?? []).filter(Boolean),
    sku: String(product.id),
    brand: { '@type': 'Brand', name: BRAND },
    category: product.category,
    offers: {
      '@type': 'Offer',
      url,
      priceCurrency: 'BRL',
      price: Number(product.price).toFixed(2),
      availability: inStock ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
      itemCondition: 'https://schema.org/NewCondition',
    },
    ...(product.reviewsCount > 0
      ? {
          aggregateRating: {
            '@type': 'AggregateRating',
            ratingValue: Number(product.rating).toFixed(1),
            reviewCount: product.reviewsCount,
          },
        }
      : {}),
  };
}

/**
 * Enquanto a peça está aberta: título, descrição, canonical, JSON-LD e ?p=<id> na URL
 * (link compartilhável). Ao fechar, volta tudo como estava.
 */
export function useProductSeo(product: Product | null): void {
  useEffect(() => {
    if (!product) return;
    const url = productUrl(product.id);
    applyPageMeta({
      title: `${product.name} | ${BRAND}`,
      description: product.description || `${product.name} — ${product.category}. ${BRAND}.`,
      url,
      image: product.images?.[0],
    });
    setJsonLd(JSON_LD_ID, productJsonLd(product, url));

    const current = new URL(window.location.href);
    const hadParam = current.searchParams.get(PRODUCT_PARAM) === String(product.id);
    if (!hadParam) {
      current.searchParams.set(PRODUCT_PARAM, String(product.id));
      window.history.replaceState(window.history.state, '', current.toString());
    }

    return () => {
      restorePageMeta();
      setJsonLd(JSON_LD_ID, null);
      const after = new URL(window.location.href);
      if (after.searchParams.get(PRODUCT_PARAM) === String(product.id)) {
        after.searchParams.delete(PRODUCT_PARAM);
        window.history.replaceState(window.history.state, '', after.toString());
      }
    };
  }, [product]);
}
