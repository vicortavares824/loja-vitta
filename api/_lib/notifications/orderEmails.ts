import type { SupabaseClient } from '@supabase/supabase-js';
import type { ServerEnv } from '../env.js';
import type { Logger } from '../logger.js';

/**
 * E-mails de pedido pelo Resend (POST https://api.resend.com/emails).
 * Opcional: sem RESEND_API_KEY/EMAIL_FROM nada é enviado. Um e-mail por evento por
 * pedido (tabela order_notifications); falha no envio libera para tentar de novo.
 * Nunca lança: notificação não pode derrubar pagamento, rastreio ou cancelamento.
 */

export type OrderEmailKind = 'paid' | 'shipped' | 'delivered' | 'cancelled';

export interface EmailOrder {
  id: string;
  customerName: string | null;
  customerEmail: string | null;
  totalAmount: number | string;
  tracking_code: string | null;
  shipping_service_name: string | null;
}

const STORE = 'VITTA BASICS';
const TIMEOUT_MS = 8_000;

const esc = (v: unknown): string =>
  String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

export function buildOrderEmail(
  kind: OrderEmailKind,
  order: EmailOrder,
  siteUrl: string,
): { subject: string; html: string } {
  const short = order.id.slice(0, 8);
  const first = (order.customerName ?? '').trim().split(/\s+/)[0] || 'cliente';
  const total = Number(order.totalAmount).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const track = order.tracking_code
    ? `<p>Código de rastreio: <strong>${esc(order.tracking_code)}</strong><br><a href="https://www.melhorrastreio.com.br/rastreio/${encodeURIComponent(order.tracking_code)}">Acompanhar entrega</a></p>`
    : '';
  const content: Record<OrderEmailKind, { subject: string; body: string }> = {
    paid: {
      subject: `Pagamento aprovado · pedido #${short}`,
      body: `<p>Recebemos o pagamento de <strong>${total}</strong>. Já estamos separando suas peças.</p>`,
    },
    shipped: {
      subject: `Seu pedido #${short} foi enviado`,
      body: `<p>Seu pedido foi postado${order.shipping_service_name ? ` via ${esc(order.shipping_service_name)}` : ''}.</p>${track}`,
    },
    delivered: {
      subject: `Pedido #${short} entregue`,
      body: '<p>Seu pedido foi entregue. Esperamos que goste! Você já pode avaliar as peças na loja.</p>',
    },
    cancelled: {
      subject: `Pedido #${short} cancelado`,
      body: '<p>Seu pedido foi cancelado. Se o pagamento já tinha sido aprovado, o estorno foi solicitado ao Mercado Pago.</p>',
    },
  };
  const { subject, body } = content[kind];
  const html = `<div style="font-family:system-ui,Segoe UI,sans-serif;color:#111;max-width:560px;margin:auto"><h1 style="font-size:18px;letter-spacing:.08em">${STORE}</h1><p>Olá, ${esc(first)}!</p>${body}<p><a href="${esc(siteUrl)}/profile">Ver meus pedidos</a></p><p style="color:#888;font-size:12px">Pedido #${short}</p></div>`;
  return { subject, html };
}

export interface NotifyDeps {
  env: Pick<ServerEnv, 'RESEND_API_KEY' | 'EMAIL_FROM' | 'SITE_URL'>;
  supabase: SupabaseClient;
  log?: Logger;
  fetchImpl?: typeof fetch;
}

/** Envia o e-mail do evento uma única vez. Retorna o que aconteceu (para log/teste). */
export async function sendOrderEmail(deps: NotifyDeps, orderId: string, kind: OrderEmailKind): Promise<string> {
  const { env, supabase, log } = deps;
  if (!env.RESEND_API_KEY || !env.EMAIL_FROM) return 'disabled';
  try {
    const { data: claimed, error: claimError } = await supabase
      .from('order_notifications')
      .upsert({ order_id: orderId, kind }, { onConflict: 'order_id,kind', ignoreDuplicates: true })
      .select('order_id');
    if (claimError) return 'no_table';
    if (!claimed || claimed.length === 0) return 'already_sent';

    const { data: order } = await supabase
      .from('orders')
      .select('id, customerName, customerEmail, totalAmount, tracking_code, shipping_service_name')
      .eq('id', orderId)
      .maybeSingle();
    const row = order as EmailOrder | null;
    if (!row?.customerEmail) return 'no_email';

    const { subject, html } = buildOrderEmail(kind, row, env.SITE_URL.replace(/\/+$/, ''));
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const response = await (deps.fetchImpl ?? fetch)('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: env.EMAIL_FROM, to: [row.customerEmail], subject, html }),
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`resend_http_${response.status}`);
    } finally {
      clearTimeout(timer);
    }
    return 'sent';
  } catch (err) {
    // Libera para nova tentativa num próximo evento.
    await supabase.from('order_notifications').delete().eq('order_id', orderId).eq('kind', kind);
    log?.warn('order_email.failed', { orderId, kind, error: err instanceof Error ? err.message : 'unknown' });
    return 'failed';
  }
}
