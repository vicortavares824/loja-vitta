/**
 * Checkout Service
 * Cliente das rotas /api/quote e /api/checkout, mais leitura do status do próprio pedido.
 * Layer: services — depends only on types and config.
 */

import type {
  CancelOrderResponse,
  CheckoutErrorCode,
  ShippingLabelResponse,
  CheckoutRequest,
  CheckoutResponse,
  QuoteRequest,
  QuoteResponse
} from '../types/checkout';
import type { Order } from '../types/ecommerce';
import { supabase } from '../config/supabase';
import type { MlAdminRequest, MlStatusView } from '../types/mercadolivre';

type ServiceErrorCode = CheckoutErrorCode | 'NETWORK_ERROR';

export const CHECKOUT_ERROR_MESSAGES_PT: Record<ServiceErrorCode, string> = {
  VALIDATION_ERROR: 'Os dados informados são inválidos. Revise e tente novamente.',
  UNAUTHENTICATED: 'Faça login para continuar com a compra.',
  METHOD_NOT_ALLOWED: 'Operação não permitida.',
  PRODUCT_NOT_FOUND: 'Algum produto da sacola não está mais disponível.',
  INVALID_VARIANT: 'Alguma cor ou tamanho da sacola não está mais disponível.',
  INVALID_COUPON: 'Cupom inválido ou indisponível.',
  COUPON_NOT_ELIGIBLE: 'Este cupom não pode ser usado neste pedido.',
  IDEMPOTENCY_KEY_REUSED: 'Esta solicitação já foi usada com outros dados. Revise sua sacola e tente novamente.',
  INSUFFICIENT_STOCK: 'Alguma peça da sacola não tem estoque suficiente. Ajuste as quantidades.',
  PRICE_CHANGED: 'Os preços foram atualizados. Revise sua sacola.',
  PAYMENT_REJECTED: 'Pagamento recusado. Tente outro cartão ou use Pix.',
  PAYMENT_PROVIDER_ERROR: 'Não foi possível processar o pagamento agora. Tente novamente em instantes.',
  SHIPPING_UNAVAILABLE: 'Não foi possível calcular o frete agora. Tente novamente em instantes.',
  SHIPPING_OPTION_UNAVAILABLE: 'A opção de frete escolhida não está disponível para este CEP. Escolha outra.',
  ORDER_NOT_FOUND: 'Pedido não encontrado.',
  ORDER_NOT_CANCELLABLE: 'Este pedido não pode mais ser cancelado. Atualize a página para ver o status atual.',
  FORBIDDEN: 'Acesso restrito ao administrador.',
  LABEL_DATA_MISSING: 'Faltam dados para gerar a etiqueta.',
  SHIPPING_LABEL_ERROR: 'O Melhor Envio recusou ou não respondeu. Confira o saldo e tente novamente.',
  LABEL_IN_PROGRESS: 'A etiqueta deste pedido já está sendo gerada. Aguarde e atualize a página.',
  ML_NOT_CONFIGURED: 'A integração com o Mercado Livre não está configurada (variáveis ML_* na Vercel).',
  ML_NOT_CONNECTED: 'Conecte a conta do Mercado Livre primeiro.',
  ML_API_ERROR: 'O Mercado Livre recusou ou não respondeu. Tente novamente.',
  ML_ITEM_NOT_OWNED: 'Este anúncio não pertence à conta do Mercado Livre conectada.',
  RATE_LIMITED: 'Muitas tentativas. Aguarde um momento e tente novamente.',
  TOO_MANY_PENDING_ORDERS: 'Você já tem pedidos aguardando pagamento. Conclua ou aguarde a expiração deles.',
  SERVER_MISCONFIGURED: 'Serviço temporariamente indisponível. Tente novamente mais tarde.',
  INTERNAL_ERROR: 'Ocorreu um erro inesperado. Tente novamente.',
  NETWORK_ERROR: 'Sem conexão com o servidor. Verifique sua internet e tente novamente.'
};

export class CheckoutError extends Error {
  code: ServiceErrorCode;
  status: number;
  details?: unknown;

  constructor(code: ServiceErrorCode, status: number, details?: unknown) {
    super(CHECKOUT_ERROR_MESSAGES_PT[code] ?? CHECKOUT_ERROR_MESSAGES_PT.INTERNAL_ERROR);
    this.name = 'CheckoutError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

const isKnownCode = (code: unknown): code is CheckoutErrorCode =>
  typeof code === 'string' &&
  code !== 'NETWORK_ERROR' &&
  Object.prototype.hasOwnProperty.call(CHECKOUT_ERROR_MESSAGES_PT, code);

async function getAccessToken(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  const token = data?.session?.access_token;
  if (!token) throw new CheckoutError('UNAUTHENTICATED', 401);
  return token;
}

async function post<TResponse>(
  url: string,
  body: unknown,
  extraHeaders: Record<string, string> = {}
): Promise<TResponse> {
  const token = await getAccessToken();

  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        ...extraHeaders
      },
      body: JSON.stringify(body)
    });
  } catch {
    throw new CheckoutError('NETWORK_ERROR', 0);
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new CheckoutError('INTERNAL_ERROR', response.status);
  }

  if (!response.ok) {
    const err = (payload as { error?: { code?: unknown; details?: unknown } } | null)?.error;
    const code = isKnownCode(err?.code) ? err.code : 'INTERNAL_ERROR';
    throw new CheckoutError(code, response.status, err?.details);
  }

  return payload as TResponse;
}

export const checkoutService = {
  async quote(req: QuoteRequest): Promise<QuoteResponse> {
    return post<QuoteResponse>('/api/quote', req);
  },

  async createCheckout(req: CheckoutRequest, idempotencyKey: string): Promise<CheckoutResponse> {
    return post<CheckoutResponse>('/api/checkout', req, { 'Idempotency-Key': idempotencyKey });
  },

  /** Admin: gera a etiqueta no Melhor Envio (generate) ou sincroniza o rastreio (refresh). */
  async shippingLabel(orderId: string, action: 'generate' | 'refresh'): Promise<ShippingLabelResponse> {
    return post<ShippingLabelResponse>('/api/admin/shipping-label', { orderId, action });
  },

  /** Admin: integração com o Mercado Livre (status, conectar, vincular, desvincular, sincronizar). */
  async mercadoLivre(body: MlAdminRequest): Promise<MlStatusView | { url: string }> {
    return post<MlStatusView | { url: string }>('/api/admin/mercadolivre', body);
  },

  /** Cancela o próprio pedido (até antes do envio). Pedido pago é estornado no servidor. */
  async cancelOrder(orderId: string): Promise<CancelOrderResponse> {
    return post<CancelOrderResponse>('/api/orders/cancel', { orderId });
  },

  /** Única leitura direta ao banco: o cliente lê o próprio pedido (RLS). */
  async getOrderStatus(orderId: string): Promise<Order['status']> {
    const { data, error } = await supabase
      .from('orders')
      .select('status')
      .eq('id', orderId)
      .single();
    if (error || !data) throw new CheckoutError('INTERNAL_ERROR', 500);
    const status = (data as { status: Order['status'] }).status;
    return status === 'pending' ? 'pending_payment' : status;
  }
};
