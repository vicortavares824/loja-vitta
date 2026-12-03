import { z } from 'zod';
import { requireAdmin } from '../_lib/auth.js';
import { route } from '../_lib/http.js';
import {
  createAuthUrl,
  createMlDeps,
  getStatus,
  linkListing,
  syncProducts,
  unlinkListing,
} from '../_lib/marketplaces/mercadoLivreService.js';
import { RATE_LIMITS } from '../_lib/rateLimit.js';
import { parseBody } from '../_lib/schemas.js';
import { createAdminClient } from '../_lib/supabase.js';

const bodySchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('status') }).strip(),
  z.object({ action: z.literal('connect') }).strip(),
  z.object({ action: z.literal('sync') }).strip(),
  z
    .object({
      action: z.literal('link'),
      productId: z.string().uuid(),
      item: z.string().trim().min(3).max(300),
    })
    .strip(),
  z.object({ action: z.literal('unlink'), listingId: z.string().uuid() }).strip(),
]);

/**
 * POST /api/admin/mercadolivre (somente admin).
 * status | connect (URL de autorização) | link (anúncio -> produto) | unlink | sync (estoque agora).
 */
export default route({
  methods: ['POST'],
  rateLimit: { key: 'user', ...RATE_LIMITS.mlAdminPerUser },
  ipRateLimit: RATE_LIMITS.perIp,
  handler: async ({ req, env, log, enforceUserRateLimit }) => {
    const supabase = createAdminClient(env);
    const admin = await requireAdmin(supabase, req.headers.authorization);
    enforceUserRateLimit(admin.id);
    const body = parseBody(bodySchema, req.body);

    if (body.action === 'status' && (!env.ML_CLIENT_ID || !env.ML_CLIENT_SECRET || !env.ML_REDIRECT_URI)) {
      return { status: 200, body: { configured: false, connected: false, nickname: null, listings: [] } };
    }
    const deps = createMlDeps(env, supabase, log);

    switch (body.action) {
      case 'status':
        return { status: 200, body: await getStatus(deps) };
      case 'connect':
        return { status: 200, body: { url: await createAuthUrl(deps, admin.id) } };
      case 'link':
        await linkListing(deps, body.productId, body.item);
        return { status: 200, body: await getStatus(deps) };
      case 'unlink':
        await unlinkListing(deps, body.listingId);
        return { status: 200, body: await getStatus(deps) };
      case 'sync': {
        const synced = await syncProducts(deps);
        log.info('admin.ml_sync', { adminId: admin.id, synced });
        return { status: 200, body: await getStatus(deps) };
      }
    }
  },
});
