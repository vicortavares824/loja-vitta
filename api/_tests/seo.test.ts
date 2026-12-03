import { describe, expect, it } from 'vitest';
import { buildMerchantFeed, buildSitemap, xmlEscape, type CatalogRow } from '../_lib/seo/catalogXml.js';

const BASE = 'https://loja.example.test';
const row = (over: Partial<CatalogRow> = {}): CatalogRow => ({
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Camiseta "Oversized" & Lisa',
  description: 'Algodão <100%>',
  price: 38,
  images: ['https://img.example.test/a.jpg'],
  category: 'Camisetas',
  inStock: true,
  stockCount: 3,
  ...over,
});

describe('xmlEscape', () => {
  it('escapes the five XML special characters', () => {
    expect(xmlEscape(`<a href="x">&'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&apos;&lt;/a&gt;');
  });
});

describe('buildSitemap', () => {
  it('lists the static pages and one link per product', () => {
    const xml = buildSitemap(BASE, [row()]);
    expect(xml).toContain(`<loc>${BASE}/</loc>`);
    expect(xml).toContain(`<loc>${BASE}/products?p=11111111-1111-4111-8111-111111111111</loc>`);
    expect(xml.match(/<url>/g)).toHaveLength(4);
  });
});

describe('buildMerchantFeed', () => {
  it('builds a Google Merchant item with price, availability and escaped text', () => {
    const xml = buildMerchantFeed(BASE, [row()]);
    expect(xml).toContain('<g:price>38.00 BRL</g:price>');
    expect(xml).toContain('<g:availability>in_stock</g:availability>');
    expect(xml).toContain('<title>Camiseta &quot;Oversized&quot; &amp; Lisa</title>');
    expect(xml).toContain('<description>Algodão &lt;100%&gt;</description>');
  });

  it('marks sold-out products and skips products without an image', () => {
    const xml = buildMerchantFeed(BASE, [row({ id: 'a', stockCount: 0 }), row({ id: 'b', images: [] })]);
    expect(xml).toContain('<g:availability>out_of_stock</g:availability>');
    expect(xml).not.toContain('<g:id>b</g:id>');
  });
});
