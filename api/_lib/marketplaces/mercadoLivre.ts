import { AppError } from '../errors.js';

/**
 * Cliente HTTP do Mercado Livre (fetch, sem SDK). Referência: developers.mercadolivre.com.br
 * - OAuth: POST /oauth/token (authorization_code | refresh_token). Access token dura 6 h;
 *   o refresh_token é de uso único e volta um novo a cada renovação.
 * - Estoque: PUT /items/{id} com available_quantity (0 pausa como out_of_stock; >0 reativa).
 *   Com variações, o PUT leva TODAS as variações (variação omitida pode ser removida).
 * - Vendas: GET /orders/{id} (order_items[].item.id/variation_id, quantity, status).
 */

const API_BASE = 'https://api.mercadolibre.com';
export const AUTH_BASE = 'https://auth.mercadolivre.com.br/authorization';
const DEFAULT_TIMEOUT_MS = 10_000;

export interface MlTokenSet {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  userId: number;
}

export interface MlItem {
  id: string;
  sellerId: number;
  title: string;
  permalink: string | null;
  status: string;
  availableQuantity: number;
  variations: Array<{ id: number; availableQuantity: number }>;
}

export interface MlOrder {
  id: number;
  status: string;
  sellerId: number;
  total: number;
  items: Array<{ itemId: string; variationId: number | null; quantity: number }>;
}

export interface MercadoLivreClient {
  exchangeCode(input: { code: string; redirectUri: string }): Promise<MlTokenSet>;
  refresh(refreshToken: string): Promise<MlTokenSet>;
  getMe(token: string): Promise<{ id: number; nickname: string | null }>;
  getItem(token: string, itemId: string): Promise<MlItem>;
  setStock(token: string, item: MlItem, quantity: number): Promise<void>;
  getOrder(token: string, orderId: string): Promise<MlOrder>;
}

export interface MercadoLivreDeps {
  clientId: string;
  clientSecret: string;
  /** Tempo máximo por chamada (padrão 10 s; menor no caminho que segue uma venda do site). */
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null;
}
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : null);

function mlError(internal: Record<string, unknown>): AppError {
  return new AppError('ML_API_ERROR', { internal });
}

export function parseTokenSet(json: unknown): MlTokenSet {
  if (!isRecord(json)) throw mlError({ operation: 'token', reason: 'invalid_json' });
  const accessToken = str(json.access_token);
  const refreshToken = str(json.refresh_token);
  const expiresIn = num(json.expires_in);
  const userId = num(json.user_id);
  if (!accessToken || !refreshToken || expiresIn === null || userId === null) {
    throw mlError({ operation: 'token', reason: 'missing_fields' });
  }
  return { accessToken, refreshToken, expiresIn, userId };
}

export function parseItem(json: unknown): MlItem {
  if (!isRecord(json)) throw mlError({ operation: 'getItem', reason: 'invalid_json' });
  const id = str(json.id);
  const sellerId = num(json.seller_id);
  if (!id || sellerId === null) throw mlError({ operation: 'getItem', reason: 'missing_fields' });
  const variations = Array.isArray(json.variations)
    ? json.variations
        .filter(isRecord)
        .map(v => ({ id: num(v.id), availableQuantity: num(v.available_quantity) ?? 0 }))
        .filter((v): v is { id: number; availableQuantity: number } => v.id !== null)
    : [];
  return {
    id,
    sellerId,
    title: str(json.title) ?? id,
    permalink: str(json.permalink),
    status: str(json.status) ?? 'unknown',
    availableQuantity: num(json.available_quantity) ?? 0,
    variations,
  };
}

/** Corpo do PUT de estoque: com variações, todas vão juntas (cada uma com a mesma quantidade). */
export function buildStockPayload(item: MlItem, quantity: number): Record<string, unknown> {
  const qty = Math.max(0, Math.floor(quantity));
  if (item.variations.length === 0) return { available_quantity: qty };
  return { variations: item.variations.map(v => ({ id: v.id, available_quantity: qty })) };
}

export function parseOrder(json: unknown): MlOrder {
  if (!isRecord(json)) throw mlError({ operation: 'getOrder', reason: 'invalid_json' });
  const id = num(json.id);
  const sellerId = isRecord(json.seller) ? num(json.seller.id) : null;
  if (id === null || sellerId === null) throw mlError({ operation: 'getOrder', reason: 'missing_fields' });
  const items = Array.isArray(json.order_items)
    ? json.order_items.filter(isRecord).flatMap(oi => {
        const item = isRecord(oi.item) ? oi.item : null;
        const itemId = item ? str(item.id) : null;
        const quantity = num(oi.quantity);
        if (!itemId || quantity === null || quantity <= 0) return [];
        return [{ itemId, variationId: item ? num(item.variation_id) : null, quantity }];
      })
    : [];
  return {
    id,
    status: str(json.status) ?? 'unknown',
    sellerId,
    total: num(json.total_amount) ?? 0,
    items,
  };
}

export function createMercadoLivreClient(deps: MercadoLivreDeps): MercadoLivreClient {
  const doFetch = deps.fetchImpl ?? fetch;

  async function call(
    operation: string,
    path: string,
    init: { method: 'GET' | 'POST' | 'PUT'; token?: string; json?: unknown; form?: Record<string, string> },
  ): Promise<unknown> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (init.token) headers.Authorization = `Bearer ${init.token}`;
    let body: string | undefined;
    if (init.form) {
      headers['Content-Type'] = 'application/x-www-form-urlencoded';
      body = new URLSearchParams(init.form).toString();
    } else if (init.json !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(init.json);
    }
    try {
      const response = await doFetch(`${API_BASE}${path}`, {
        method: init.method,
        headers,
        body,
        signal: controller.signal,
      });
      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        // Só código e mensagem curta vão para o log interno (nunca tokens).
        const error = isRecord(json) ? (str(json.error) ?? str(json.message)) : null;
        throw mlError({ operation, httpStatus: response.status, error });
      }
      return json;
    } catch (err) {
      if (err instanceof AppError) throw err;
      const aborted = err instanceof Error && err.name === 'AbortError';
      throw mlError({ operation, reason: aborted ? 'timeout' : 'network' });
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    async exchangeCode({ code, redirectUri }) {
      const json = await call('exchangeCode', '/oauth/token', {
        method: 'POST',
        form: {
          grant_type: 'authorization_code',
          client_id: deps.clientId,
          client_secret: deps.clientSecret,
          code,
          redirect_uri: redirectUri,
        },
      });
      return parseTokenSet(json);
    },

    async refresh(refreshToken) {
      const json = await call('refresh', '/oauth/token', {
        method: 'POST',
        form: {
          grant_type: 'refresh_token',
          client_id: deps.clientId,
          client_secret: deps.clientSecret,
          refresh_token: refreshToken,
        },
      });
      return parseTokenSet(json);
    },

    async getMe(token) {
      const json = await call('getMe', '/users/me', { method: 'GET', token });
      const id = isRecord(json) ? num(json.id) : null;
      if (id === null) throw mlError({ operation: 'getMe', reason: 'missing_id' });
      return { id, nickname: isRecord(json) ? str(json.nickname) : null };
    },

    async getItem(token, itemId) {
      return parseItem(await call('getItem', `/items/${encodeURIComponent(itemId)}`, { method: 'GET', token }));
    },

    async setStock(token, item, quantity) {
      await call('setStock', `/items/${encodeURIComponent(item.id)}`, {
        method: 'PUT',
        token,
        json: buildStockPayload(item, quantity),
      });
    },

    async getOrder(token, orderId) {
      return parseOrder(await call('getOrder', `/orders/${encodeURIComponent(orderId)}`, { method: 'GET', token }));
    },
  };
}
