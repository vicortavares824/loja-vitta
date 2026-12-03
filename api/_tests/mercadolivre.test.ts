import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  buildStockPayload,
  parseItem,
  parseOrder,
  type MercadoLivreClient,
  type MlItem,
  type MlOrder,
} from '../_lib/marketplaces/mercadoLivre.js';
import {
  completeAuth,
  getAccessToken,
  mapOrderItems,
  parseItemId,
  processNotification,
  shouldProcessNotification,
  syncProducts,
  type MlDeps,
} from '../_lib/marketplaces/mercadoLivreService.js';

const NOW = new Date('2026-11-28T12:00:00Z');
const CLIENT_ID = '5503910054141466';
const SELLER = 478055419;
const PRODUCT = '11111111-1111-4111-8111-111111111111';

const account = (expiresAt = '2026-11-28T18:00:00Z') => ({
  ml_user_id: SELLER,
  nickname: 'VITTA',
  access_token: 'APP_USR-old',
  refresh_token: 'TG-old',
  expires_at: expiresAt,
});

interface FakeOptions {
  accounts?: Array<ReturnType<typeof account> | null>;
  stateRows?: Array<{ created_at: string }>;
  listings?: Array<{ ml_item_id: string; product_id: string }>;
  rpc?: Record<string, unknown>;
}

/** Supabase encadeável mínimo: leituras por tabela, escritas registradas e rpc configurável. */
function fakeSupabase(opts: FakeOptions = {}) {
  const writes: Array<{ table: string; values: unknown }> = [];
  let accountReads = 0;
  const rpc = vi.fn(async (name: string) => ({ data: opts.rpc?.[name] ?? true, error: null }));
  const from = (table: string) => {
    const query = {
      select: () => query,
      eq: () => query,
      in: () => query,
      lt: () => query,
      order: () => query,
      delete: () => query,
      upsert: (values: unknown) => {
        writes.push({ table, values });
        return Promise.resolve({ error: null });
      },
      insert: (values: unknown) => {
        writes.push({ table, values });
        return Promise.resolve({ error: null });
      },
      update: (values: unknown) => {
        writes.push({ table, values });
        return query;
      },
      maybeSingle: async () => {
        if (table === 'ml_account') {
          const list = opts.accounts ?? [account()];
          return { data: list[Math.min(accountReads++, list.length - 1)], error: null };
        }
        return { data: null, error: null };
      },
      then: (resolve: (v: unknown) => void) => {
        if (table === 'ml_oauth_states') return resolve({ data: opts.stateRows ?? [], error: null });
        if (table === 'ml_listings') return resolve({ data: opts.listings ?? [], error: null });
        if (table === 'products') {
          return resolve({ data: [{ id: PRODUCT, stockCount: 3, inStock: true }], error: null });
        }
        return resolve({ data: [], error: null });
      },
    };
    return query;
  };
  return { client: { from, rpc } as unknown as SupabaseClient, writes, rpc };
}

const paidOrder = (status = 'paid'): MlOrder => ({
  id: 2000003508897196,
  status,
  sellerId: SELLER,
  total: 50,
  items: [{ itemId: 'MLB123456789', variationId: 174390848694, quantity: 2 }],
});

function fakeMl(overrides: Partial<MercadoLivreClient> = {}): MercadoLivreClient {
  const item: MlItem = {
    id: 'MLB123456789',
    sellerId: SELLER,
    title: 'Camiseta',
    permalink: null,
    status: 'active',
    availableQuantity: 5,
    variations: [],
  };
  const tokens = { accessToken: 'APP_USR-new', refreshToken: 'TG-new', expiresIn: 21600, userId: SELLER };
  return {
    exchangeCode: vi.fn(async () => tokens),
    refresh: vi.fn(async () => tokens),
    getMe: vi.fn(async () => ({ id: SELLER, nickname: 'VITTA' })),
    getItem: vi.fn(async () => item),
    setStock: vi.fn(async () => undefined),
    getOrder: vi.fn(async () => paidOrder()),
    ...overrides,
  };
}

const deps = (supabase: SupabaseClient, ml: MercadoLivreClient): MlDeps => ({
  supabase,
  ml,
  clientId: CLIENT_ID,
  redirectUri: 'https://loja.example.test/api/ml/callback',
  now: () => NOW,
});

const notification = (over: Record<string, unknown> = {}) => ({
  resource: '/orders/2000003508897196',
  user_id: SELLER,
  topic: 'orders_v2',
  application_id: Number(CLIENT_ID),
  ...over,
});

describe('parsers', () => {
  it('parses an item with variations', () => {
    const item = parseItem({
      id: 'MLB1',
      seller_id: 9,
      title: 'X',
      status: 'active',
      available_quantity: 8,
      variations: [
        { id: 10, available_quantity: 4 },
        { id: 11, available_quantity: 4 },
      ],
    });
    expect(item.variations).toEqual([
      { id: 10, availableQuantity: 4 },
      { id: 11, availableQuantity: 4 },
    ]);
  });

  it('parses an order and skips malformed lines', () => {
    const order = parseOrder({
      id: 7,
      status: 'paid',
      seller: { id: SELLER },
      total_amount: 50,
      order_items: [{ item: { id: 'MLB1', variation_id: 3 }, quantity: 1 }, { item: {}, quantity: 1 }],
    });
    expect(order.items).toEqual([{ itemId: 'MLB1', variationId: 3, quantity: 1 }]);
  });

  it('accepts codes and links as item ids', () => {
    expect(parseItemId('MLB1234567')).toBe('MLB1234567');
    expect(parseItemId('https://produto.mercadolivre.com.br/MLB-1234567-camiseta-_JM')).toBe('MLB1234567');
    expect(parseItemId('qualquer coisa')).toBeNull();
  });
});

describe('buildStockPayload', () => {
  it('sends available_quantity for items without variations', () => {
    expect(buildStockPayload({ variations: [] } as unknown as MlItem, 4)).toEqual({ available_quantity: 4 });
  });

  it('sends every variation so none is removed, never negative', () => {
    const item = {
      variations: [
        { id: 1, availableQuantity: 9 },
        { id: 2, availableQuantity: 0 },
      ],
    } as unknown as MlItem;
    expect(buildStockPayload(item, -3)).toEqual({
      variations: [
        { id: 1, available_quantity: 0 },
        { id: 2, available_quantity: 0 },
      ],
    });
  });
});

describe('mapOrderItems', () => {
  it('sums quantities per linked product and ignores unlinked listings', () => {
    const order = {
      ...paidOrder(),
      items: [
        { itemId: 'MLB1', variationId: 1, quantity: 1 },
        { itemId: 'MLB1', variationId: 2, quantity: 2 },
        { itemId: 'MLB9', variationId: null, quantity: 5 },
      ],
    };
    expect(mapOrderItems(order, new Map([['MLB1', PRODUCT]]))).toEqual([{ product_id: PRODUCT, quantity: 3 }]);
  });
});

describe('getAccessToken', () => {
  it('reuses a token that is still valid', async () => {
    const { client } = fakeSupabase();
    const ml = fakeMl();
    expect((await getAccessToken(deps(client, ml))).token).toBe('APP_USR-old');
    expect(ml.refresh).not.toHaveBeenCalled();
  });

  it('refreshes a token about to expire and stores the rotated refresh token', async () => {
    const { client, writes } = fakeSupabase({ accounts: [account('2026-11-28T12:02:00Z')] });
    expect((await getAccessToken(deps(client, fakeMl()))).token).toBe('APP_USR-new');
    expect(writes).toContainEqual(
      expect.objectContaining({ table: 'ml_account', values: expect.objectContaining({ refresh_token: 'TG-new' }) }),
    );
  });

  it('uses the token another request refreshed concurrently', async () => {
    const rotated = { ...account(), access_token: 'APP_USR-other', refresh_token: 'TG-other' };
    const { client } = fakeSupabase({ accounts: [account('2026-11-28T12:01:00Z'), rotated] });
    const ml = fakeMl({ refresh: vi.fn(async () => Promise.reject(new Error('invalid_grant'))) });
    expect((await getAccessToken(deps(client, ml))).token).toBe('APP_USR-other');
  });

  it('asks to connect when there is no account', async () => {
    const { client } = fakeSupabase({ accounts: [null] });
    await expect(getAccessToken(deps(client, fakeMl()))).rejects.toMatchObject({ code: 'ML_NOT_CONNECTED' });
  });
});

describe('completeAuth', () => {
  it('rejects an unknown or expired state without exchanging the code', async () => {
    const ml = fakeMl();
    for (const stateRows of [[], [{ created_at: '2026-11-28T11:00:00Z' }]]) {
      const { client } = fakeSupabase({ stateRows });
      await expect(completeAuth(deps(client, ml), 'TG-code', 'state')).rejects.toMatchObject({
        code: 'UNAUTHENTICATED',
      });
    }
    expect(ml.exchangeCode).not.toHaveBeenCalled();
  });

  it('exchanges the code and stores the account for a fresh state', async () => {
    const { client, writes } = fakeSupabase({ stateRows: [{ created_at: '2026-11-28T11:58:00Z' }] });
    const result = await completeAuth(deps(client, fakeMl()), 'TG-code', 'state');
    expect(result.nickname).toBe('VITTA');
    expect(writes).toContainEqual(expect.objectContaining({ table: 'ml_account' }));
  });
});

describe('processNotification', () => {
  it('ignores other topics, apps, users and sellers without touching stock', async () => {
    const cases: Array<[Record<string, unknown>, string, MlOrder?]> = [
      [{ topic: 'items' }, 'ignored_topic'],
      [{ application_id: 1 }, 'ignored_application'],
      [{ resource: '/questions/1' }, 'ignored_resource'],
      [{ user_id: 1 }, 'ignored_user'],
      [{}, 'ignored_seller', { ...paidOrder(), sellerId: 1 }],
    ];
    for (const [over, expected, order] of cases) {
      const { client, rpc } = fakeSupabase();
      const ml = fakeMl(order ? { getOrder: vi.fn(async () => order) } : {});
      expect(await processNotification(deps(client, ml), notification(over))).toBe(expected);
      expect(rpc).not.toHaveBeenCalled();
    }
  });

  it('applies a paid order once and pushes the new stock to the listings', async () => {
    const { client, rpc } = fakeSupabase({ listings: [{ ml_item_id: 'MLB123456789', product_id: PRODUCT }] });
    const ml = fakeMl();

    expect(await processNotification(deps(client, ml), notification())).toBe('applied');
    expect(rpc).toHaveBeenCalledWith(
      'apply_ml_order_stock',
      expect.objectContaining({ p_items: [{ product_id: PRODUCT, quantity: 2 }] }),
    );
    expect(ml.setStock).toHaveBeenCalled();
  });

  it('does not apply the same order twice', async () => {
    const { client } = fakeSupabase({
      listings: [{ ml_item_id: 'MLB123456789', product_id: PRODUCT }],
      rpc: { apply_ml_order_stock: false },
    });
    const ml = fakeMl();
    expect(await processNotification(deps(client, ml), notification())).toBe('already_applied');
    expect(ml.setStock).not.toHaveBeenCalled();
  });

  it('waits for payment and reverts cancelled orders', async () => {
    const pending = fakeSupabase();
    const pendingMl = fakeMl({ getOrder: vi.fn(async () => paidOrder('payment_required')) });
    expect(await processNotification(deps(pending.client, pendingMl), notification())).toBe('not_paid');

    const cancelled = fakeSupabase();
    const cancelledMl = fakeMl({ getOrder: vi.fn(async () => paidOrder('cancelled')) });
    await processNotification(deps(cancelled.client, cancelledMl), notification());
    expect(cancelled.rpc).toHaveBeenCalledWith('revert_ml_order_stock', expect.anything());
  });
});

describe('shouldProcessNotification', () => {
  it('drops forged or foreign notifications before any Mercado Livre call', async () => {
    const { client } = fakeSupabase();
    const base = { supabase: client, clientId: CLIENT_ID };
    expect(await shouldProcessNotification(base, notification({ topic: 'items' }), 1)).toBe(false);
    expect(await shouldProcessNotification(base, notification({ application_id: 1 }), 1)).toBe(false);
    expect(await shouldProcessNotification(base, notification({ resource: '/orders/abc' }), 1)).toBe(false);
    expect(await shouldProcessNotification(base, notification({ user_id: 1 }), 1)).toBe(false);
  });

  it('accepts a valid notification once per 30 seconds', async () => {
    const { client } = fakeSupabase();
    const base = { supabase: client, clientId: CLIENT_ID };
    const body = notification({ resource: '/orders/555' });
    expect(await shouldProcessNotification(base, body, 1_000)).toBe(true);
    expect(await shouldProcessNotification(base, body, 10_000)).toBe(false);
    expect(await shouldProcessNotification(base, body, 40_000)).toBe(true);
  });
});

describe('syncProducts deadline', () => {
  it('stops before calling Mercado Livre once the budget is spent', async () => {
    const { client } = fakeSupabase({ listings: [{ ml_item_id: 'MLB123456789', product_id: PRODUCT }] });
    const ml = fakeMl();
    const synced = await syncProducts(deps(client, ml), [PRODUCT], { deadlineAt: Date.now() - 1 });
    expect(synced).toBe(0);
    expect(ml.setStock).not.toHaveBeenCalled();
  });
});
