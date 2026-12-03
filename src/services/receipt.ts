/**
 * Recibo do pedido: HTML próprio, sem dependências, aberto numa janela para imprimir
 * ou "Salvar como PDF" pelo navegador. Todo texto do pedido é escapado.
 */
import type { Order } from '../types/ecommerce';

const STORE = 'VITTA BASICS';
const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/** Endereço gravado nos pedidos do PDV (create_pos_sale); o recibo omite o frete. */
export const POS_SHIPPING_ADDRESS = 'Venda presencial';

const PAYMENT_LABEL: Record<string, string> = {
  pix: 'Pix',
  card: 'Cartão de crédito',
  cash: 'Dinheiro',
  pix_pos: 'Pix na maquininha',
  card_pos: 'Cartão na maquininha',
};
const STATUS_LABEL: Record<string, string> = {
  pending: 'Aguardando pagamento',
  pending_payment: 'Aguardando pagamento',
  processing: 'Pago, em preparação',
  shipped: 'Enviado',
  delivered: 'Entregue',
  cancelled: 'Cancelado',
};

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildReceiptHtml(order: Order): string {
  const items = order.items ?? [];
  const itemsTotal = items.reduce((sum, i) => sum + Number(i.price) * Number(i.quantity), 0);
  const subtotal = order.subtotalAmount ?? itemsTotal;
  const discount = order.discountAmount ?? 0;
  const shipping = order.shippingAmount ?? Math.max(0, Number(order.totalAmount) - subtotal + discount);
  const rows = items
    .map(
      i => `<tr><td>${escapeHtml(i.productName)}<br><small>${escapeHtml(
        [i.selectedColor, i.selectedSize].filter(Boolean).join(' / '),
      )}</small></td><td class="n">${escapeHtml(i.quantity)}</td><td class="n">${brl(Number(i.price))}</td><td class="n">${brl(
        Number(i.price) * Number(i.quantity),
      )}</td></tr>`,
    )
    .join('');
  const isPos = order.shippingAddress === POS_SHIPPING_ADDRESS;
  const line = (label: string, value: string) => `<tr><td colspan="3">${label}</td><td class="n">${value}</td></tr>`;

  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
<title>Recibo #${escapeHtml(String(order.id).slice(0, 8))} | ${STORE}</title>
<style>
body{font:14px/1.5 system-ui,-apple-system,Segoe UI,sans-serif;color:#111;max-width:720px;margin:32px auto;padding:0 16px}
h1{font-size:20px;letter-spacing:.08em;margin:0}header{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:2px solid #111;padding-bottom:12px}
table{width:100%;border-collapse:collapse;margin:20px 0}td,th{padding:8px 4px;border-bottom:1px solid #ddd;text-align:left;vertical-align:top}
.n{text-align:right;white-space:nowrap}small{color:#666}tfoot td{border:0}.total td{font-weight:700;font-size:16px;border-top:2px solid #111}
section{margin-top:16px}h2{font-size:12px;letter-spacing:.1em;text-transform:uppercase;color:#666;margin:0 0 4px}
@media print{button{display:none}body{margin:0}}
</style></head><body>
<header><div><h1>${STORE}</h1><small>Recibo do pedido</small></div>
<div class="n"><strong>#${escapeHtml(String(order.id).slice(0, 8))}</strong><br><small>${escapeHtml(
    new Date(order.createdAt).toLocaleString('pt-BR'),
  )}</small></div></header>
<section><h2>Cliente</h2>${escapeHtml(order.customerName)}<br><small>${escapeHtml(order.customerEmail)}</small></section>
<table><thead><tr><th>Item</th><th class="n">Qtd.</th><th class="n">Preço</th><th class="n">Total</th></tr></thead>
<tbody>${rows}</tbody><tfoot>
${line('Subtotal', brl(subtotal))}
${discount > 0 ? line(`Desconto${order.couponUsed ? ` (${escapeHtml(order.couponUsed)})` : ''}`, `- ${brl(discount)}`) : ''}
${isPos ? '' : line(`Frete${order.shippingServiceName ? ` (${escapeHtml(order.shippingServiceName)})` : ''}`, shipping > 0 ? brl(shipping) : 'Grátis')}
<tr class="total"><td colspan="3">Total</td><td class="n">${brl(Number(order.totalAmount))}</td></tr>
</tfoot></table>
<section><h2>Pagamento</h2>${escapeHtml(PAYMENT_LABEL[order.paymentMethod] ?? order.paymentMethod)} · ${escapeHtml(
    STATUS_LABEL[order.status] ?? order.status,
  )}</section>
<section><h2>Entrega</h2>${escapeHtml(order.shippingAddress)}${
    order.trackingCode ? `<br><small>Rastreio: ${escapeHtml(order.trackingCode)}</small>` : ''
  }</section>
<p><button onclick="window.print()">Imprimir / salvar PDF</button></p>
</body></html>`;
}

/** Abre o recibo numa janela nova (chamar a partir de um clique) e já oferece imprimir. */
export function openReceipt(order: Order): boolean {
  const win = window.open('', '_blank', 'noopener=no,width=820,height=900');
  if (!win) return false;
  win.document.open();
  win.document.write(buildReceiptHtml(order));
  win.document.close();
  win.focus();
  setTimeout(() => win.print(), 300);
  return true;
}
