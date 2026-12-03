/**
 * XML gerado a partir do catálogo: sitemap (sitemaps.org 0.9) e feed do Google Merchant
 * (RSS 2.0 com namespace g:). Funções puras; as rotas só buscam os produtos.
 */

export interface CatalogRow {
  id: string;
  name: string;
  description: string | null;
  price: number | string;
  images: unknown;
  category: string | null;
  inStock: boolean | null;
  stockCount: number | null;
}

const BRAND = 'VITTA BASICS';
const STATIC_PAGES: Array<{ path: string; priority: string }> = [
  { path: '/', priority: '1.0' },
  { path: '/products', priority: '0.9' },
  { path: '/categories', priority: '0.8' },
];

export function xmlEscape(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function productLink(base: string, id: string): string {
  return `${base}/products?p=${encodeURIComponent(id)}`;
}

function firstImage(images: unknown): string | null {
  if (!Array.isArray(images)) return null;
  const url = images.find((v): v is string => typeof v === 'string' && /^https?:\/\//.test(v));
  return url ?? null;
}

function isAvailable(row: CatalogRow): boolean {
  return row.inStock !== false && (row.stockCount ?? 1) > 0;
}

export function buildSitemap(base: string, products: readonly CatalogRow[]): string {
  const urls = [
    ...STATIC_PAGES.map(
      p =>
        `  <url><loc>${xmlEscape(base + p.path)}</loc><changefreq>weekly</changefreq><priority>${p.priority}</priority></url>`,
    ),
    ...products.map(
      p =>
        `  <url><loc>${xmlEscape(productLink(base, p.id))}</loc><changefreq>weekly</changefreq><priority>0.7</priority></url>`,
    ),
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`;
}

/** Feed do Google Merchant Center. Produtos sem imagem ficam de fora (o Google recusa). */
export function buildMerchantFeed(base: string, products: readonly CatalogRow[]): string {
  const items = products.flatMap(p => {
    const image = firstImage(p.images);
    if (!image) return [];
    const description = (p.description || p.name).replace(/\s+/g, ' ').trim().slice(0, 4900);
    return [
      [
        '    <item>',
        `      <g:id>${xmlEscape(p.id)}</g:id>`,
        `      <title>${xmlEscape(p.name.slice(0, 150))}</title>`,
        `      <description>${xmlEscape(description)}</description>`,
        `      <link>${xmlEscape(productLink(base, p.id))}</link>`,
        `      <g:image_link>${xmlEscape(image)}</g:image_link>`,
        `      <g:price>${Number(p.price).toFixed(2)} BRL</g:price>`,
        `      <g:availability>${isAvailable(p) ? 'in_stock' : 'out_of_stock'}</g:availability>`,
        '      <g:condition>new</g:condition>',
        `      <g:brand>${BRAND}</g:brand>`,
        ...(p.category ? [`      <g:product_type>${xmlEscape(p.category)}</g:product_type>`] : []),
        '      <g:identifier_exists>no</g:identifier_exists>',
        '    </item>',
      ].join('\n'),
    ];
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">',
    '  <channel>',
    `    <title>${BRAND}</title>`,
    `    <link>${xmlEscape(base)}</link>`,
    '    <description>Catálogo VITTA BASICS</description>',
    ...items,
    '  </channel>',
    '</rss>',
    '',
  ].join('\n');
}
