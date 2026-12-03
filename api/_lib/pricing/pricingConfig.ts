import type { SupabaseClient } from '@supabase/supabase-js';
import { COUPON_RULES, type CouponKind, type CouponRule } from '../config/coupons.js';
import { FREE_SHIPPING_THRESHOLD_CENTS } from '../config/shipping.js';
import type { Logger } from '../logger.js';

export interface PricingConfig {
  rules: ReadonlyArray<CouponRule>;
  /** null = frete grátis desligado. */
  freeShippingThresholdCents: number | null;
}

export const DEFAULT_PRICING_CONFIG: PricingConfig = {
  rules: COUPON_RULES,
  freeShippingThresholdCents: FREE_SHIPPING_THRESHOLD_CENTS,
};

interface CouponRow {
  code: string;
  kind: CouponKind;
  percent_bps: number | null;
  fixed_cents: number | null;
  first_purchase_only: boolean;
  min_subtotal_cents: number | null;
  expires_at: string | null;
  active: boolean;
}

export function toCouponRule(row: CouponRow): CouponRule {
  return {
    code: row.code.toUpperCase(),
    confirmed: row.active,
    kind: row.kind,
    percentBps: row.percent_bps,
    fixedCents: row.fixed_cents,
    firstPurchaseOnly: row.first_purchase_only,
    minSubtotalCents: row.min_subtotal_cents,
    expiresAt: row.expires_at,
  };
}

/**
 * Cupons e frete grátis definidos no painel (tabelas coupons e store_settings).
 * Se as tabelas ainda não existem (migração não aplicada) ou a leitura falha,
 * usa os valores do código, para o checkout nunca parar por causa disso.
 */
export async function loadPricingConfig(supabase: SupabaseClient, log?: Logger): Promise<PricingConfig> {
  const [settings, coupons] = await Promise.all([
    supabase.from('store_settings').select('free_shipping_threshold_cents').eq('id', 1).maybeSingle(),
    supabase
      .from('coupons')
      .select('code, kind, percent_bps, fixed_cents, first_purchase_only, min_subtotal_cents, expires_at, active'),
  ]);
  if (settings.error || coupons.error) {
    log?.warn('pricing.config_fallback', {
      settingsError: settings.error ?? null,
      couponsError: coupons.error ?? null,
    });
    return DEFAULT_PRICING_CONFIG;
  }
  const row = settings.data as { free_shipping_threshold_cents: number | null } | null;
  return {
    rules: ((coupons.data ?? []) as CouponRow[]).map(toCouponRule),
    freeShippingThresholdCents: row ? row.free_shipping_threshold_cents : FREE_SHIPPING_THRESHOLD_CENTS,
  };
}
