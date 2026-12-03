import { describe, it, expect } from 'vitest';
import { buildReceiptHtml, escapeHtml } from '../../services/receipt';
import type { Order } from '../../types/ecommerce';

const order = {
  id: '5fa41a95-dc8d-4302-a8cb-a471debac889',
  customerName: 'Ana <script>',
  customerEmail: 'ana@example.test',
  items: [
    { productId: 'p1', productName: 'Camiseta', price: 38, quantity: 2, selectedColor: 'Preto', selectedSize: 'M', image: '' },
  ],
  totalAmount: 86.69,
  subtotalAmount: 76,
  discountAmount: 0,
  shippingAmount: 10.69,
  couponUsed: null,
  status: 'processing',
  createdAt: '2026-11-26T23:15:44Z',
  paymentMethod: 'card',
  shippingAddress: 'Rua A, 1 - Centro',
  shippingServiceName: 'Correios SEDEX',
  trackingCode: 'AA123BR',
} as unknown as Order;

describe('buildReceiptHtml', () => {
  it('lists items, subtotal, shipping, total, payment and tracking', () => {
    const html = buildReceiptHtml(order);
    expect(html).toContain('#5fa41a95');
    expect(html).toMatch(/Camiseta[\s\S]*Preto \/ M/);
    expect(html).toContain('Frete (Correios SEDEX)');
    expect(html).toContain('Cartão de crédito · Pago, em preparação');
    expect(html).toContain('Rastreio: AA123BR');
  });

  it('escapes customer text', () => {
    const html = buildReceiptHtml(order);
    expect(html).toContain('Ana &lt;script&gt;');
    expect(html).not.toContain('<script>');
  });

  it('shows free shipping and the coupon discount', () => {
    const html = buildReceiptHtml({ ...order, shippingAmount: 0, discountAmount: 7.6, couponUsed: 'VITTA10' } as Order);
    expect(html).toContain('Grátis');
    expect(html).toContain('Desconto (VITTA10)');
  });
});

describe('escapeHtml', () => {
  it('escapes the HTML special characters', () => {
    expect(escapeHtml(`<a href="x">'&`)).toBe('&lt;a href=&quot;x&quot;&gt;&#39;&amp;');
  });
});
