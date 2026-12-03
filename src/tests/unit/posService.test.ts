import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Product } from '../../types/ecommerce';

const rpc = vi.fn();
const mercadoLivre = vi.fn();

vi.mock('../../config/supabase', () => ({ supabase: { rpc: (...args: unknown[]) => rpc(...args) } }));
vi.mock('../../services/checkoutService', () => ({
  checkoutService: { mercadoLivre: (...args: unknown[]) => mercadoLivre(...args) },
}));

import {
  buildPosOrder,
  cartSubtotal,
  createPosSale,
  lineKey,
  quantityInCart,
  availableStock,
  syncMercadoLivreStock,
  toPosSaleError,
  PosSaleError,
  type PosCartLine,
} from '../../services/posService';
import { buildReceiptHtml } from '../../services/receipt';

const product = (over: Partial<Product> = {}): Product =>
  ({
    id: '11111111-1111-1111-1111-111111111111',
    name: 'Camiseta Básica',
    price: 39.9,
    images: ['https://img.test/a.jpg'],
    colors: [{ name: 'Preto', hex: '#000' }],
    sizes: ['M'],
    inStock: true,
    stockCount: 5,
    ...over,
  }) as Product;

const line = (over: Partial<PosCartLine> = {}): PosCartLine => {
  const p = over.product ?? product();
  return { key: lineKey(p.id, 'Preto', 'M'), product: p, quantity: 2, color: 'Preto', size: 'M', ...over };
};

beforeEach(() => {
  rpc.mockReset();
  mercadoLivre.mockReset();
});

describe('cart helpers', () => {
  it('sums lines with cent rounding', () => {
    expect(cartSubtotal([line(), line({ quantity: 1, key: 'x' })])).toBe(119.7);
  });

  it('counts quantity per product across variants', () => {
    const lines = [line(), line({ key: 'other', quantity: 3, color: 'Branco' })];
    expect(quantityInCart(lines, product().id)).toBe(5);
  });

  it('treats out-of-stock products as zero available', () => {
    expect(availableStock(product({ inStock: false, stockCount: 4 }))).toBe(0);
    expect(availableStock(product({ stockCount: 4 }))).toBe(4);
  });
});

describe('createPosSale', () => {
  it('calls the RPC with items, payment, trimmed name and discount', async () => {
    rpc.mockResolvedValue({ data: 'order-1', error: null });

    const id = await createPosSale({ lines: [line()], payment: 'pix_pos', customerName: '  Ana ', discount: 5 });

    expect(id).toBe('order-1');
    expect(rpc).toHaveBeenCalledWith('create_pos_sale', {
      p_items: [{ product_id: product().id, quantity: 2, color: 'Preto', size: 'M' }],
      p_payment: 'pix_pos',
      p_customer_name: 'Ana',
      p_discount: 5,
    });
  });

  it('maps INSUFFICIENT_STOCK with details into a readable error', async () => {
    rpc.mockResolvedValue({
      data: null,
      error: {
        message: 'INSUFFICIENT_STOCK',
        details: JSON.stringify([{ productId: 'p', name: 'Camiseta Básica', requested: 3, available: 1 }]),
      },
    });

    const err = await createPosSale({ lines: [line()], payment: 'cash', customerName: '', discount: 0 }).catch(e => e);

    expect(err).toBeInstanceOf(PosSaleError);
    expect(err.code).toBe('INSUFFICIENT_STOCK');
    expect(err.message).toContain('Camiseta Básica (pedido 3, disponível 1)');
  });

  it('maps unknown errors to UNKNOWN and FORBIDDEN to its message', () => {
    expect(toPosSaleError({ message: 'boom' }).code).toBe('UNKNOWN');
    expect(toPosSaleError({ message: 'FORBIDDEN' }).message).toMatch(/administradores/);
  });
});

describe('buildPosOrder', () => {
  it('builds a paid in-person order whose receipt has no shipping line', () => {
    const order = buildPosOrder('abcdef12-0000', { lines: [line()], payment: 'card_pos', customerName: '', discount: 9.8 }, '');

    expect(order).toMatchObject({
      customerName: 'Cliente balcão',
      subtotalAmount: 79.8,
      discountAmount: 9.8,
      totalAmount: 70,
      status: 'processing',
      shippingAddress: 'Venda presencial',
    });
    const html = buildReceiptHtml(order);
    expect(html).toContain('Cartão na maquininha');
    expect(html).not.toContain('Frete');
  });
});

describe('syncMercadoLivreStock', () => {
  it('requests a sync and swallows errors when ML is not configured', async () => {
    mercadoLivre.mockResolvedValueOnce({ connected: true });
    await expect(syncMercadoLivreStock()).resolves.toBe(true);
    expect(mercadoLivre).toHaveBeenCalledWith({ action: 'sync' });

    mercadoLivre.mockRejectedValueOnce(new Error('ML_NOT_CONFIGURED'));
    await expect(syncMercadoLivreStock()).resolves.toBe(false);
  });
});
