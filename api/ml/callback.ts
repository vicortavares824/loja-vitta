import { route } from '../_lib/http.js';
import { completeAuth, createMlDeps } from '../_lib/marketplaces/mercadoLivreService.js';
import { createAdminClient } from '../_lib/supabase.js';

function firstParam(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? '';
}

/**
 * GET /api/ml/callback: retorno do OAuth do Mercado Livre (navegador redirecionado).
 * O state (uso único, 10 min) prova que a conexão foi iniciada por um admin no painel.
 * Sempre devolve o admin ao painel com ?ml=connected ou ?ml=error (sem detalhes na URL).
 */
export default route({
  methods: ['GET'],
  cors: false,
  ipRateLimit: { max: 20, windowMs: 60_000 },
  handler: async ({ req, env, log }) => {
    const base = env.SITE_URL.replace(/\/+$/, '');
    const code = firstParam(req.query.code);
    const state = firstParam(req.query.state);

    let outcome = 'error';
    if (code && state) {
      try {
        await completeAuth(createMlDeps(env, createAdminClient(env), log), code, state);
        outcome = 'connected';
      } catch (err) {
        log.warn('ml.callback_failed', { error: err });
      }
    }
    return { status: 302, body: {}, headers: { Location: `${base}/admin?ml=${outcome}` } };
  },
});
