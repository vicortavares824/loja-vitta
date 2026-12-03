import type { VercelRequest, VercelResponse } from '@vercel/node';
import { loadEnv } from './_lib/env.js';
import { createLogger } from './_lib/logger.js';
import { buildMerchantFeed, type CatalogRow } from './_lib/seo/catalogXml.js';
import { createAdminClient } from './_lib/supabase.js';

/** GET /feed/google-shopping.xml (rewrite): feed para o Google Merchant Center. Cache de 1 h. */
export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.status(405).end();
    return;
  }
  try {
    const env = loadEnv();
    const { data, error } = await createAdminClient(env)
      .from('products')
      .select('id, name, description, price, images, category, inStock, stockCount')
      .order('name');
    if (error) throw error;
    const base = env.SITE_URL.replace(/\/+$/, '');
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=86400');
    res.status(200).send(buildMerchantFeed(base, (data ?? []) as CatalogRow[]));
  } catch (err) {
    createLogger().error('merchant_feed.failed', { error: err });
    res.status(500).end();
  }
}
