/**
 * Metadados da página no navegador (title, description, Open Graph, canonical e JSON-LD).
 * Os valores do index.html são guardados na primeira chamada e restaurados ao fechar.
 */

export interface PageMeta {
  title: string;
  description: string;
  url: string;
  image?: string;
}

interface MetaKey {
  attr: 'name' | 'property';
  key: string;
}

type MetaName =
  | 'description'
  | 'ogTitle'
  | 'ogDescription'
  | 'ogUrl'
  | 'ogImage'
  | 'ogType'
  | 'twTitle'
  | 'twDescription'
  | 'twImage';

const META_KEYS: Record<MetaName, MetaKey> = {
  description: { attr: 'name', key: 'description' },
  ogTitle: { attr: 'property', key: 'og:title' },
  ogDescription: { attr: 'property', key: 'og:description' },
  ogUrl: { attr: 'property', key: 'og:url' },
  ogImage: { attr: 'property', key: 'og:image' },
  ogType: { attr: 'property', key: 'og:type' },
  twTitle: { attr: 'name', key: 'twitter:title' },
  twDescription: { attr: 'name', key: 'twitter:description' },
  twImage: { attr: 'name', key: 'twitter:image' },
};

let defaults: { title: string; meta: Record<string, string | null>; canonical: string | null } | null = null;

function metaEl({ attr, key }: MetaKey): HTMLMetaElement {
  let el = document.head.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  return el;
}

function canonicalEl(): HTMLLinkElement {
  let el = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (!el) {
    el = document.createElement('link');
    el.rel = 'canonical';
    document.head.appendChild(el);
  }
  return el;
}

function snapshotDefaults(): void {
  if (defaults) return;
  const meta: Record<string, string | null> = {};
  for (const [name, key] of Object.entries(META_KEYS)) {
    meta[name] = document.head.querySelector(`meta[${key.attr}="${key.key}"]`)?.getAttribute('content') ?? null;
  }
  defaults = {
    title: document.title,
    meta,
    canonical: document.head.querySelector('link[rel="canonical"]')?.getAttribute('href') ?? null,
  };
}

/** Descrição limpa e no tamanho que o Google mostra (~155 caracteres). */
export function summarize(text: string, max = 155): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1).trimEnd()}…`;
}

export function applyPageMeta(page: PageMeta, type: 'website' | 'product' = 'product'): void {
  snapshotDefaults();
  document.title = page.title;
  const description = summarize(page.description);
  const values: Record<MetaName, string> = {
    description,
    ogTitle: page.title,
    ogDescription: description,
    ogUrl: page.url,
    ogImage: page.image ?? defaults?.meta.ogImage ?? '',
    ogType: type,
    twTitle: page.title,
    twDescription: description,
    twImage: page.image ?? defaults?.meta.twImage ?? '',
  };
  for (const [name, value] of Object.entries(values)) {
    metaEl(META_KEYS[name as MetaName]).setAttribute('content', value);
  }
  canonicalEl().href = page.url;
}

export function restorePageMeta(): void {
  if (!defaults) return;
  document.title = defaults.title;
  for (const [name, value] of Object.entries(defaults.meta)) {
    const el = metaEl(META_KEYS[name as MetaName]);
    if (value === null) el.remove();
    else el.setAttribute('content', value);
  }
  if (defaults.canonical) canonicalEl().href = defaults.canonical;
  else document.head.querySelector('link[rel="canonical"]')?.remove();
}

/** Insere (ou remove, com null) um bloco <script type="application/ld+json">. */
export function setJsonLd(id: string, data: object | null): void {
  const existing = document.getElementById(id);
  if (!data) {
    existing?.remove();
    return;
  }
  const el = existing ?? document.createElement('script');
  el.id = id;
  el.setAttribute('type', 'application/ld+json');
  el.textContent = JSON.stringify(data);
  if (!existing) document.head.appendChild(el);
}
