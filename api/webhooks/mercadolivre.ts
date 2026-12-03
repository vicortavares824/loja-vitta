import { waitUntil } from '@vercel/functions';
import { route } from '../_lib/http.js';
import {
  createMlDeps,
  processNotification,
  shouldProcessNotification,
  type MlNotification,
} from '../_lib/marketplaces/mercadoLivreService.js';
import { createAdminClient } from '../_lib/supabase.js';

/**
 * POST /api/webhooks/mercadolivre: notificações do Mercado Livre (tópico orders_v2).
 * O ML exige HTTP 200 em até 500 ms (senão desativa os tópicos), então a resposta sai na hora
 * e o processamento continua em segundo plano. A notificação não é assinada: o serviço
 * confere app e vendedor e busca o pedido de volta na API antes de mexer no estoque.
 */
export default route({
  methods: ['POST'],
  cors: false,
  // Folgado para as rajadas legítimas do ML; corta envio em massa de um mesmo IP.
  ipRateLimit: { max: 120, windowMs: 60_000 },
  handler: async ({ req, env, log }) => {
    const body = (typeof req.body === 'object' && req.body !== null ? req.body : {}) as MlNotification;
    if (env.ML_CLIENT_ID && env.ML_CLIENT_SECRET && env.ML_REDIRECT_URI) {
      const deps = createMlDeps(env, createAdminClient(env), log);
      if (!(await shouldProcessNotification(deps, body))) {
        return { status: 200, body: { received: true } };
      }
      waitUntil(
        processNotification(deps, body)
          .then(result => log.info('ml.notification', { topic: body.topic, result }))
          .catch((err: unknown) => log.error('ml.notification_failed', { topic: body.topic, error: err })),
      );
    }
    return { status: 200, body: { received: true } };
  },
});
