/**
 * PDV (venda presencial): monta o carrinho de balcão, chama a RPC create_pos_sale
 * (supabase/migrations/20261206000000_pos_sales.sql) e depois sincroniza o estoque
 * com o Mercado Livre.
 */
import { supabase } from '../config/supabase';
import { checkoutService } from './checkoutService';
import { POS_SHIPPING_ADDRESS } from './receipt';
import type { Order, Product } from '../types/ecommerce';

export type PosPayment = 'cash' | 'pix_pos' | 'card_pos';

export const POS_PAYMENT_OPTIONS: ReadonlyArray<{ id: PosPayment; label: string }> = [
  { id: 'cash', label: 'Dinheiro' },
  { id: 'pix_pos', label: 'Pix na maquininha' },
  { id: 'card_pos', label: 'Cartão na maquininha' },
];

export interface PosCartLine {
  key: string;
  product: Product;
  quantity: number;
  color: string;
  size: string;
}

export interface PosShortage {
  productId: string;
  name?: string;
  requested: number;
  available: number;
}

export type PosErrorCode =
  | 'FORBIDDEN'
  | 'INVALID_ITEMS'
  | 'INVALID_PAYMENT'
  | 'INVALID_DISCOUNT'
  | 'PRODUCT_NOT_FOUND'
  | 'INSUFFICIENT_STOCK'
  | 'UNKNOWN';

const ERROR_MESSAGES: Record<PosErrorCode, string> = {
  FORBIDDEN: 'Somente administradores podem registrar vendas no PDV.',
  INVALID_ITEMS: 'Itens inválidos. Revise o carrinho.',
  INVALID_PAYMENT: 'Escolha a forma de pagamento.',
  INVALID_DISCOUNT: 'O desconto não pode ser negativo nem maior que o subtotal.',
  PRODUCT_NOT_FOUND: 'Um dos produtos não existe mais. Atualize a lista.',
  INSUFFICIENT_STOCK: 'Estoque insuficiente.',
  UNKNOWN: 'Não foi possível registrar a venda. Tente novamente.',
};

function posErrorText(code: PosErrorCode, shortages: readonly PosShortage[]): string {
  if (code !== 'INSUFFICIENT_STOCK' || shortages.length === 0) return ERROR_MESSAGES[code];
  const list = shortages.map(s => `${s.name ?? 'produto'} (pedido ${s.requested}, disponível ${s.available})`);
  return `${ERROR_MESSAGES.INSUFFICIENT_STOCK} ${list.join('; ')}.`;
}

export class PosSaleError extends Error {
  readonly code: PosErrorCode;
  readonly shortages: readonly PosShortage[];

  constructor(code: PosErrorCode, shortages: readonly PosShortage[] = []) {
    super(posErrorText(code, shortages));
    this.name = 'PosSaleError';
    this.code = code;
    this.shortages = shortages;
  }
}

const KNOWN_CODES = (Object.keys(ERROR_MESSAGES) as PosErrorCode[]).filter(c => c !== 'UNKNOWN');

function parseShortages(details: unknown): PosShortage[] {
  if (typeof details !== 'string' || !details) return [];
  try {
    const parsed: unknown = JSON.parse(details);
    return Array.isArray(parsed) ? (parsed as PosShortage[]) : [];
  } catch {
    return [];
  }
}

/** Converte o erro do PostgREST (message = código da RAISE EXCEPTION) em PosSaleError. */
export function toPosSaleError(error: { message?: string; details?: unknown } | null | undefined): PosSaleError {
  const message = error?.message ?? '';
  const code = KNOWN_CODES.find(c => message.includes(c)) ?? 'UNKNOWN';
  return new PosSaleError(code, code === 'INSUFFICIENT_STOCK' ? parseShortages(error?.details) : []);
}

export const lineKey = (productId: Product['id'], color: string, size: string): string =>
  `${productId}|${color}|${size}`;

export const roundMoney = (value: number): number => Math.round(value * 100) / 100;

export function cartSubtotal(lines: readonly PosCartLine[]): number {
  return roundMoney(lines.reduce((sum, l) => sum + roundMoney(Number(l.product.price) * l.quantity), 0));
}

/** Quantidade já no carrinho de um produto (todas as cores/tamanhos), para limitar ao estoque. */
export function quantityInCart(lines: readonly PosCartLine[], productId: Product['id']): number {
  return lines.filter(l => l.product.id === productId).reduce((sum, l) => sum + l.quantity, 0);
}

export function availableStock(product: Product): number {
  return product.inStock ? Math.max(0, Number(product.stockCount) || 0) : 0;
}

export interface PosSaleInput {
  lines: readonly PosCartLine[];
  payment: PosPayment;
  customerName: string;
  discount: number;
}

export async function createPosSale(input: PosSaleInput): Promise<string> {
  const { data, error } = await supabase.rpc('create_pos_sale', {
    p_items: input.lines.map(l => ({
      product_id: String(l.product.id),
      quantity: l.quantity,
      color: l.color,
      size: l.size,
    })),
    p_payment: input.payment,
    p_customer_name: input.customerName.trim(),
    p_discount: roundMoney(input.discount),
  });
  if (error) throw toPosSaleError(error);
  if (typeof data !== 'string' || !data) throw new PosSaleError('UNKNOWN');
  return data;
}

/** Pedido para o recibo, montado com os mesmos valores que o servidor calcula. */
export function buildPosOrder(orderId: string, input: PosSaleInput, adminEmail: string): Order {
  const subtotal = cartSubtotal(input.lines);
  const discount = roundMoney(input.discount);
  return {
    id: orderId,
    customerName: input.customerName.trim() || 'Cliente balcão',
    customerEmail: adminEmail,
    items: input.lines.map(l => ({
      productId: l.product.id,
      productName: l.product.name,
      price: Number(l.product.price),
      quantity: l.quantity,
      selectedColor: l.color,
      selectedSize: l.size,
      image: l.product.images?.[0] ?? '',
    })),
    totalAmount: roundMoney(subtotal - discount),
    subtotalAmount: subtotal,
    discountAmount: discount,
    shippingAmount: 0,
    status: 'processing',
    createdAt: new Date().toISOString(),
    paymentMethod: input.payment,
    shippingAddress: POS_SHIPPING_ADDRESS,
  };
}

/** Envia o estoque novo aos anúncios do Mercado Livre. Falha (ML não configurado) não bloqueia a venda. */
export async function syncMercadoLivreStock(): Promise<boolean> {
  try {
    await checkoutService.mercadoLivre({ action: 'sync' });
    return true;
  } catch {
    return false;
  }
}
