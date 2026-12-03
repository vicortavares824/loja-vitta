import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { calculatePricing, type CatalogProduct } from '../_lib/pricing/engine.js';
import { DEFAULT_PRICING_CONFIG, loadPricingConfig } from '../_lib/pricing/pricingConfig.js';

function fakeSupabase(settings: unknown, coupons: unknown, error: unknown = null) {
  const from = (table: string) => {
    const result = table === 'store_settings' ? { data: settings, error } : { data: coupons, error };
    const query = {
      select: () => query,
      eq: () => query,
      maybeSingle: async () => result,
      then: (resolve: (v: unknown) => void) => resolve(result),
    };
    return query;
  };
  return { from } as unknown as SupabaseClient;
}

const PRODUCT = '11111111-1111-4111-8111-111111111111';
const catalog = new Map<string, CatalogProduct>([
  [PRODUCT, { id: PRODUCT, name: 'X', priceCents: 10_000, colors: ['Preto'], sizes: ['M'], image: '' }],
]);
const items = [{ productId: PRODUCT, color: 'Preto', size: 'M', quantity: 1 }];

describe('loadPricingConfig', () => {
  it('falls back to the code defaults when the tables do not exist yet', async () => {
    const config = await loadPricingConfig(fakeSupabase(null, null, { message: 'relation does not exist' }));
    expect(config).toBe(DEFAULT_PRICING_CONFIG);
  });

  it('maps admin coupons and the free shipping threshold', async () => {
    const config = await loadPricingConfig(
      fakeSupabase({ free_shipping_threshold_cents: null }, [
        {
          code: 'vitta10',
          kind: 'percent',
          percent_bps: 1000,
          fixed_cents: null,
          first_purchase_only: false,
          min_subtotal_cents: null,
          expires_at: null,
          active: true,
        },
      ]),
    );
    expect(config.freeShippingThresholdCents).toBeNull();
    expect(config.rules[0]).toMatchObject({ code: 'VITTA10', confirmed: true, percentBps: 1000 });

    const pricing = calculatePricing({
      items,
      catalog,
      couponCode: 'vitta10',
      hasPriorOrder: false,
      shippingBaseCents: 2_000,
      rules: config.rules,
      freeShippingThresholdCents: config.freeShippingThresholdCents,
    });
    expect(pricing).toMatchObject({ discountCents: 1_000, shippingCents: 2_000, totalCents: 11_000 });
  });

  it('gives free shipping at the configured threshold', () => {
    const pricing = calculatePricing({
      items,
      catalog,
      hasPriorOrder: false,
      shippingBaseCents: 2_000,
      freeShippingThresholdCents: 10_000,
    });
    expect(pricing.shippingCents).toBe(0);
  });
});
