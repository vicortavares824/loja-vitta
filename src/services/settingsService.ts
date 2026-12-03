/**
 * Configurações da loja e cupons (tabelas store_settings e coupons, migração 20261203000000).
 * Leitura pública só do frete grátis; cupons e edição exigem admin (RLS com is_admin()).
 */
import { supabase } from '../config/supabase';

/** Usado enquanto a tabela não existe (espelha api/_lib/config/shipping.ts). */
export const DEFAULT_FREE_SHIPPING_CENTS = 150_000;

export type CouponKind = 'percent' | 'fixed' | 'free_shipping';

export interface Coupon {
  code: string;
  kind: CouponKind;
  percentBps: number | null;
  fixedCents: number | null;
  firstPurchaseOnly: boolean;
  minSubtotalCents: number | null;
  expiresAt: string | null;
  active: boolean;
}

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

const toCoupon = (r: CouponRow): Coupon => ({
  code: r.code,
  kind: r.kind,
  percentBps: r.percent_bps,
  fixedCents: r.fixed_cents,
  firstPurchaseOnly: r.first_purchase_only,
  minSubtotalCents: r.min_subtotal_cents,
  expiresAt: r.expires_at,
  active: r.active,
});

export const COUPON_CODE_PATTERN = /^[A-Z0-9_-]{3,32}$/;

export const settingsService = {
  /** Frete grátis a partir de (centavos); null = desligado. Sem a tabela, o padrão. */
  async getFreeShippingThresholdCents(): Promise<number | null> {
    const { data, error } = await supabase
      .from('store_settings')
      .select('free_shipping_threshold_cents')
      .eq('id', 1)
      .maybeSingle();
    if (error || !data) return DEFAULT_FREE_SHIPPING_CENTS;
    return (data as { free_shipping_threshold_cents: number | null }).free_shipping_threshold_cents;
  },

  async setFreeShippingThresholdCents(cents: number | null): Promise<void> {
    const { error } = await supabase
      .from('store_settings')
      .update({ free_shipping_threshold_cents: cents, updated_at: new Date().toISOString() })
      .eq('id', 1);
    if (error) throw error;
  },

  async listCoupons(): Promise<Coupon[]> {
    const { data, error } = await supabase.from('coupons').select('*').order('created_at', { ascending: false });
    if (error) throw error;
    return ((data ?? []) as CouponRow[]).map(toCoupon);
  },

  async saveCoupon(c: Coupon): Promise<void> {
    const { error } = await supabase.from('coupons').upsert({
      code: c.code.trim().toUpperCase(),
      kind: c.kind,
      percent_bps: c.kind === 'percent' ? c.percentBps : null,
      fixed_cents: c.kind === 'fixed' ? c.fixedCents : null,
      first_purchase_only: c.firstPurchaseOnly,
      min_subtotal_cents: c.minSubtotalCents,
      expires_at: c.expiresAt,
      active: c.active,
    });
    if (error) throw error;
  },

  async deleteCoupon(code: string): Promise<void> {
    const { error } = await supabase.from('coupons').delete().eq('code', code);
    if (error) throw error;
  },
};
