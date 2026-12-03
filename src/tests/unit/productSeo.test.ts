import { describe, it, expect } from 'vitest';
import { productJsonLd, productUrl } from '../../seo/useProductSeo';
import { summarize } from '../../seo/seo';
import type { Product } from '../../types/ecommerce';

const product = {
  id: 'p1',
  name: 'Camiseta Oversized',
  description: 'Algodão pesado',
  price: 38,
  images: ['https://img.example.test/a.jpg'],
  category: 'Camisetas',
  inStock: true,
  stockCount: 3,
  rating: 4.5,
  reviewsCount: 2,
} as unknown as Product;

type Json = Record<string, any>;

describe('productJsonLd', () => {
  it('describes price, stock and rating for Google', () => {
    const data = productJsonLd(product, productUrl('p1', 'https://loja.example.test')) as Json;
    expect(data['@type']).toBe('Product');
    expect(data.offers).toMatchObject({
      price: '38.00',
      priceCurrency: 'BRL',
      availability: 'https://schema.org/InStock',
      url: 'https://loja.example.test/products?p=p1',
    });
    expect(data.aggregateRating).toMatchObject({ ratingValue: '4.5', reviewCount: 2 });
  });

  it('omits the rating without reviews and marks sold-out items', () => {
    const data = productJsonLd({ ...product, reviewsCount: 0, stockCount: 0 }, 'u') as Json;
    expect(data.aggregateRating).toBeUndefined();
    expect(data.offers.availability).toBe('https://schema.org/OutOfStock');
  });
});

describe('summarize', () => {
  it('collapses whitespace and cuts long descriptions with an ellipsis', () => {
    expect(summarize('  a   b  ')).toBe('a b');
    const cut = summarize('x'.repeat(200));
    expect(cut).toHaveLength(155);
    expect(cut.endsWith('…')).toBe(true);
  });
});
