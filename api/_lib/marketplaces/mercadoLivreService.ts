import { randomBytes } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { MlStatusView } from '../../../src/types/mercadolivre.js';
import type { ServerEnv } from '../env.js';
import { AppError } from '../errors.js';
import type { Logger } from '../logger.js';
import {
  AUTH_BASE,
  createMercadoLivreClient,
  type MercadoLivreClient,
  type MlOrder,
  type MlTokenSet,
} from './mercadoLivre.js';

/** Validade do state do OAuth. */
const STATE_TTL_MS = 10 * 60_000;
/** Renova o access token quando faltar menos que isto para expirar. */
const REFRESH_MARGIN_MS = 5 * 60_000;
const ITEM_ID_PATTERN = /MLB-?(\d{6,})/i;

export interface MlDeps {
  supabase: SupabaseClient;
  ml: MercadoLivreClient;
  clientId: string;
  redirectUri: string;
  log?: Logger;
  now?: () => Date;
}

interface AccountRow {
  ml_user_id: number;
  nickname: string | null;
  access_token: string;
  refresh_token: string;
  expires_at: string;
}

interface ListingRow {
  id: string;
  product_id: string;
  ml_item_id: string;
}

function dbError(operation: string, error: unknown): AppError {
  return new AppError('INTERNAL_ERROR', { internal: { operation, error } });
}

const nowOf = (deps: Pick<MlDeps, 'now'>): Date => (deps.now ?? (() => new Date()))();

/** Monta as dependências a partir do ambiente; sem as variáveis ML_* vira ML_NOT_CONFIGURED. */
export function createMlDeps(
  env: ServerEnv,
  supabase: SupabaseClient,
  log?: Logger,
  options: { timeoutMs?: number } = {},
): MlDeps {
  if (!env.ML_CLIENT_ID || !env.ML_CLIENT_SECRET || !env.ML_REDIRECT_URI) {
    throw new AppError('ML_NOT_CONFIGURED');
  }
  return {
    supabase,
    log,
    clientId: env.ML_CLIENT_ID,
    redirectUri: env.ML_REDIRECT_URI,
    ml: createMercadoLivreClient({
      clientId: env.ML_CLIENT_ID,
      clientSecret: env.ML_CLIENT_SECRET,
      timeoutMs: options.timeoutMs,
    }),
  };
}

/** Aceita "MLB123", "MLB-123" ou o link do anúncio; devolve "MLB123". */
export function parseItemId(input: string): string | null {
  const match = ITEM_ID_PATTERN.exec(input.trim());
  return match ? `MLB${match[1]}` : null;
}

// ---------------------------------------------------------------- conta / OAuth

/** Gera o state (anti-CSRF) e devolve a URL de autorização do Mercado Livre. */
export async function createAuthUrl(deps: MlDeps, adminId: string): Promise<string> {
  const state = randomBytes(24).toString('base64url');
  const staleBefore = new Date(nowOf(deps).getTime() - STATE_TTL_MS).toISOString();
  await deps.supabase.from('ml_oauth_states').delete().lt('created_at', staleBefore);
  const { error } = await deps.supabase.from('ml_oauth_states').insert({ state, admin_id: adminId });
  if (error) throw dbError('createAuthUrl', error);

  const params = new URLSearchParams({
    response_type: 'code',
    client_id: deps.clientId,
    redirect_uri: deps.redirectUri,
    state,
  });
  return `${AUTH_BASE}?${params.toString()}`;
}

const SAVE_TOKEN_ATTEMPTS = 3;
const REFRESH_RACE_WAIT_MS = 750;
const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

/**
 * Grava os tokens. Com novas tentativas: depois de uma renovação o refresh_token antigo já
 * foi consumido no ML, então perder esta gravação desconectaria a loja.
 */
async function saveTokens(deps: MlDeps, tokens: MlTokenSet, nickname?: string | null): Promise<void> {
  const expiresAt = new Date(nowOf(deps).getTime() + tokens.expiresIn * 1000).toISOString();
  const row = {
    id: 1,
    ml_user_id: tokens.userId,
    ...(nickname !== undefined ? { nickname } : {}),
    access_token: tokens.accessToken,
    refresh_token: tokens.refreshToken,
    expires_at: expiresAt,
    updated_at: nowOf(deps).toISOString(),
  };
  let lastError: unknown = null;
  for (let attempt = 0; attempt < SAVE_TOKEN_ATTEMPTS; attempt += 1) {
    const { error } = await deps.supabase.from('ml_account').upsert(row);
    if (!error) return;
    lastError = error;
  }
  throw dbError('saveTokens', lastError);
}

/** Retorno do OAuth: confere e consome o state (uso único), troca o code e guarda a conta. */
export async function completeAuth(deps: MlDeps, code: string, state: string): Promise<{ nickname: string | null }> {
  const { data, error } = await deps.supabase
    .from('ml_oauth_states')
    .delete()
    .eq('state', state)
    .select('created_at');
  if (error) throw dbError('completeAuth.state', error);
  const row = (data as Array<{ created_at: string }> | null)?.[0];
  if (!row || nowOf(deps).getTime() - new Date(row.created_at).getTime() > STATE_TTL_MS) {
    throw new AppError('UNAUTHENTICATED', { internal: { reason: 'invalid_or_expired_state' } });
  }

  const tokens = await deps.ml.exchangeCode({ code, redirectUri: deps.redirectUri });
  const me = await deps.ml.getMe(tokens.accessToken);
  await saveTokens(deps, tokens, me.nickname);
  deps.log?.info('ml.connected', { mlUserId: tokens.userId });
  return { nickname: me.nickname };
}

async function loadAccount(supabase: SupabaseClient): Promise<AccountRow | null> {
  const { data, error } = await supabase
    .from('ml_account')
    .select('ml_user_id, nickname, access_token, refresh_token, expires_at')
    .eq('id', 1)
    .maybeSingle();
  if (error) throw dbError('loadAccount', error);
  return (data as AccountRow | null) ?? null;
}

/**
 * Access token válido, renovando quando perto de expirar. O refresh_token é de uso único:
 * se outra requisição renovou ao mesmo tempo, a nossa falha e relemos o token novo.
 */
export async function getAccessToken(deps: MlDeps): Promise<{ token: string; mlUserId: number }> {
  const account = await loadAccount(deps.supabase);
  if (!account) throw new AppError('ML_NOT_CONNECTED');
  const expiresAt = new Date(account.expires_at).getTime();
  if (expiresAt - nowOf(deps).getTime() > REFRESH_MARGIN_MS) {
    return { token: account.access_token, mlUserId: account.ml_user_id };
  }
  try {
    const tokens = await deps.ml.refresh(account.refresh_token);
    await saveTokens(deps, tokens);
    return { token: tokens.accessToken, mlUserId: tokens.userId };
  } catch (err) {
    // Outra requisição pode estar renovando agora: espera um pouco e relê.
    await sleep(REFRESH_RACE_WAIT_MS);
    const current = await loadAccount(deps.supabase);
    if (current && current.refresh_token !== account.refresh_token) {
      return { token: current.access_token, mlUserId: current.ml_user_id };
    }
    throw err;
  }
}

// ---------------------------------------------------------------- anúncios

export async function getStatus(deps: MlDeps): Promise<MlStatusView> {
  const account = await loadAccount(deps.supabase);
  const { data, error } = await deps.supabase
    .from('ml_listings')
    .select(
      'id, product_id, ml_item_id, title, permalink, ml_status, last_synced_at, last_sync_error, products(name, stockCount)',
    )
    .order('created_at', { ascending: false });
  if (error) throw dbError('getStatus', error);
  const rows = (data ?? []) as Array<Record<string, unknown>>;
  return {
    configured: true,
    connected: account !== null,
    nickname: account?.nickname ?? null,
    listings: rows.map(r => {
      const product = (r.products ?? null) as { name?: string; stockCount?: number } | null;
      return {
        id: String(r.id),
        productId: String(r.product_id),
        productName: product?.name ?? null,
        productStock: Number(product?.stockCount ?? 0),
        mlItemId: String(r.ml_item_id),
        title: (r.title as string | null) ?? null,
        permalink: (r.permalink as string | null) ?? null,
        mlStatus: (r.ml_status as string | null) ?? null,
        lastSyncedAt: (r.last_synced_at as string | null) ?? null,
        lastSyncError: (r.last_sync_error as string | null) ?? null,
      };
    }),
  };
}

/** Vincula um anúncio (da própria conta) a um produto e já envia o estoque do site. */
export async function linkListing(deps: MlDeps, productId: string, itemRef: string): Promise<void> {
  const itemId = parseItemId(itemRef);
  if (!itemId) {
    throw new AppError('VALIDATION_ERROR', {
      details: [{ path: 'item', message: 'Código ou link do anúncio inválido.' }],
    });
  }
  const { token, mlUserId } = await getAccessToken(deps);
  const item = await deps.ml.getItem(token, itemId);
  if (item.sellerId !== mlUserId) throw new AppError('ML_ITEM_NOT_OWNED');

  const { data: product, error: productError } = await deps.supabase
    .from('products')
    .select('id')
    .eq('id', productId)
    .maybeSingle();
  if (productError) throw dbError('linkListing.product', productError);
  if (!product) throw new AppError('PRODUCT_NOT_FOUND');

  const { error } = await deps.supabase.from('ml_listings').upsert(
    {
      product_id: productId,
      ml_item_id: item.id,
      title: item.title,
      permalink: item.permalink,
      ml_status: item.status,
    },
    { onConflict: 'ml_item_id' },
  );
  if (error) throw dbError('linkListing', error);
  await syncProducts(deps, [productId]);
}

export async function unlinkListing(deps: Pick<MlDeps, 'supabase'>, listingId: string): Promise<void> {
  const { error } = await deps.supabase.from('ml_listings').delete().eq('id', listingId);
  if (error) throw dbError('unlinkListing', error);
}

/**
 * Estoque único: cada anúncio vinculado recebe o estoque atual do produto no site
 * (0 pausa o anúncio sozinho). Sem `productIds`, sincroniza todos. Falha por anúncio
 * fica registrada em last_sync_error e não interrompe os demais.
 */
export async function syncProducts(
  deps: MlDeps,
  productIds?: readonly string[],
  options: { deadlineAt?: number } = {},
): Promise<number> {
  let query = deps.supabase.from('ml_listings').select('id, product_id, ml_item_id');
  if (productIds) {
    if (productIds.length === 0) return 0;
    query = query.in('product_id', [...productIds]);
  }
  const { data, error } = await query;
  if (error) throw dbError('syncProducts.listings', error);
  const listings = (data ?? []) as ListingRow[];
  if (listings.length === 0) return 0;

  const ids = [...new Set(listings.map(l => l.product_id))];
  const { data: products, error: productsError } = await deps.supabase
    .from('products')
    .select('id, stockCount, inStock')
    .in('id', ids);
  if (productsError) throw dbError('syncProducts.products', productsError);
  const stockById = new Map(
    ((products ?? []) as Array<{ id: string; stockCount: number | null; inStock: boolean | null }>).map(p => [
      p.id,
      p.inStock === false ? 0 : Math.max(0, Number(p.stockCount ?? 0)),
    ]),
  );

  const { token } = await getAccessToken(deps);
  let synced = 0;
  for (const listing of listings) {
    if (options.deadlineAt !== undefined && Date.now() > options.deadlineAt) {
      deps.log?.warn('ml.sync_deadline_reached', { remaining: listings.length - synced });
      break;
    }
    const quantity = stockById.get(listing.product_id) ?? 0;
    try {
      const item = await deps.ml.getItem(token, listing.ml_item_id);
      await deps.ml.setStock(token, item, quantity);
      await deps.supabase
        .from('ml_listings')
        .update({
          title: item.title,
          permalink: item.permalink,
          ml_status: quantity === 0 ? 'paused' : item.status,
          last_synced_at: nowOf(deps).toISOString(),
          last_sync_error: null,
        })
        .eq('id', listing.id);
      synced += 1;
    } catch (err) {
      const message = err instanceof AppError ? err.message : 'Falha inesperada';
      deps.log?.warn('ml.sync_failed', { listingId: listing.id, error: err });
      await deps.supabase.from('ml_listings').update({ last_sync_error: message }).eq('id', listing.id);
    }
  }
  return synced;
}

const SITE_SYNC_CALL_TIMEOUT_MS = 3_000;
const SITE_SYNC_BUDGET_MS = 8_000;

/** Atalho para quem vende no site: sincroniza sem derrubar o fluxo se o ML não estiver configurado. */
export async function syncAfterSiteChange(
  env: ServerEnv,
  supabase: SupabaseClient,
  productIds: readonly string[],
  log?: Logger,
): Promise<void> {
  if (!env.ML_CLIENT_ID || !env.ML_CLIENT_SECRET || !env.ML_REDIRECT_URI || productIds.length === 0) return;
  try {
    // Roda em waitUntil dentro da função de checkout: prazo total curto para não ser cortado.
    const deps = createMlDeps(env, supabase, log, { timeoutMs: SITE_SYNC_CALL_TIMEOUT_MS });
    await syncProducts(deps, productIds, { deadlineAt: Date.now() + SITE_SYNC_BUDGET_MS });
  } catch (err) {
    if (err instanceof AppError && err.code === 'ML_NOT_CONNECTED') return;
    log?.warn('ml.sync_after_site_change_failed', { error: err });
  }
}

// ---------------------------------------------------------------- vendas (webhook)

export interface MlNotification {
  resource?: unknown;
  user_id?: unknown;
  topic?: unknown;
  application_id?: unknown;
}

/** Itens do pedido convertidos em produtos da loja (anúncios não vinculados são ignorados). */
export function mapOrderItems(
  order: MlOrder,
  productByItem: ReadonlyMap<string, string>,
): Array<{ product_id: string; quantity: number }> {
  const totals = new Map<string, number>();
  for (const item of order.items) {
    const productId = productByItem.get(item.itemId);
    if (productId) totals.set(productId, (totals.get(productId) ?? 0) + item.quantity);
  }
  return [...totals].map(([product_id, quantity]) => ({ product_id, quantity }));
}

const DEDUPE_WINDOW_MS = 30_000;
const DEDUPE_MAX_ENTRIES = 500;
const recentResources = new Map<string, number>();

/**
 * Filtro barato antes de qualquer chamada ao ML: tópico, app, recurso, vendedor conectado
 * (só leitura do banco, sem renovar token) e a mesma notificação há menos de 30 s
 * (por instância). Notificação falsa em massa para aqui sem gastar a cota da API.
 */
export async function shouldProcessNotification(
  deps: Pick<MlDeps, 'supabase' | 'clientId'>,
  body: MlNotification,
  now: number = Date.now(),
): Promise<boolean> {
  if (body.topic !== 'orders_v2' || String(body.application_id ?? '') !== deps.clientId) return false;
  if (typeof body.resource !== 'string' || !/^\/orders\/\d+$/.test(body.resource)) return false;

  const account = await loadAccount(deps.supabase);
  if (!account || String(body.user_id ?? '') !== String(account.ml_user_id)) return false;

  const seenAt = recentResources.get(body.resource);
  if (seenAt !== undefined && now - seenAt < DEDUPE_WINDOW_MS) return false;
  if (recentResources.size >= DEDUPE_MAX_ENTRIES) recentResources.clear();
  recentResources.set(body.resource, now);
  return true;
}

const PAID_STATUSES = new Set(['paid']);
const CANCELLED_STATUSES = new Set(['cancelled', 'invalid']);

async function revertOrder(deps: MlDeps, order: MlOrder): Promise<string> {
  const { data, error } = await deps.supabase.rpc('revert_ml_order_stock', {
    p_ml_order_id: order.id,
    p_status: order.status,
  });
  if (error) throw dbError('revert_ml_order_stock', error);
  if (data !== true) return 'nothing_to_revert';
  const { data: row } = await deps.supabase.from('ml_orders').select('items').eq('ml_order_id', order.id).maybeSingle();
  const productIds = ((row as { items?: Array<{ product_id: string }> } | null)?.items ?? []).map(i => i.product_id);
  await syncProducts(deps, productIds);
  return 'reverted';
}

async function applyPaidOrder(deps: MlDeps, order: MlOrder): Promise<string> {
  const itemIds = [...new Set(order.items.map(i => i.itemId))];
  const { data: listings, error: listingsError } = await deps.supabase
    .from('ml_listings')
    .select('ml_item_id, product_id')
    .in('ml_item_id', itemIds);
  if (listingsError) throw dbError('applyPaidOrder.listings', listingsError);
  const productByItem = new Map(
    ((listings ?? []) as Array<{ ml_item_id: string; product_id: string }>).map(l => [l.ml_item_id, l.product_id]),
  );
  const items = mapOrderItems(order, productByItem);
  if (items.length === 0) return 'no_linked_items';

  const { data: applied, error } = await deps.supabase.rpc('apply_ml_order_stock', {
    p_ml_order_id: order.id,
    p_status: order.status,
    p_items: items,
    p_total: order.total,
  });
  if (error) throw dbError('apply_ml_order_stock', error);
  if (applied !== true) return 'already_applied';

  await syncProducts(deps, items.map(i => i.product_id));
  deps.log?.info('ml.order_applied', { mlOrderId: order.id, items: items.length });
  return 'applied';
}

/**
 * Processa uma notificação orders_v2. A notificação não é assinada: confere app e vendedor
 * e sempre busca o pedido de volta na API com o próprio token (nunca confia no corpo).
 */
export async function processNotification(deps: MlDeps, body: MlNotification): Promise<string> {
  if (body.topic !== 'orders_v2') return 'ignored_topic';
  if (String(body.application_id ?? '') !== deps.clientId) return 'ignored_application';
  const match = typeof body.resource === 'string' ? /^\/orders\/(\d+)$/.exec(body.resource) : null;
  if (!match) return 'ignored_resource';

  const { token, mlUserId } = await getAccessToken(deps);
  if (String(body.user_id ?? '') !== String(mlUserId)) return 'ignored_user';

  const order = await deps.ml.getOrder(token, match[1]);
  if (order.sellerId !== mlUserId) return 'ignored_seller';
  if (CANCELLED_STATUSES.has(order.status)) return revertOrder(deps, order);
  if (!PAID_STATUSES.has(order.status)) return 'not_paid';
  return applyPaidOrder(deps, order);
}
