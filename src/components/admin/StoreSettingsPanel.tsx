import { useCallback, useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { COUPON_CODE_PATTERN, settingsService, type Coupon, type CouponKind } from '../../services/settingsService';

export interface StoreSettingsPanelProps {
  showToast: (message: string, type?: 'success' | 'info' | 'error') => void;
}

const BUTTON =
  'min-h-[40px] inline-flex items-center justify-center gap-2 px-4 rounded-[2px] font-display text-[12px] uppercase tracking-[0.08em] disabled:opacity-40';
const INPUT = 'min-h-[40px] w-full bg-ink border border-line-strong rounded-[2px] px-3 text-sm text-paper';

const KIND_LABEL: Record<CouponKind, string> = {
  percent: '% de desconto',
  fixed: 'R$ de desconto',
  free_shipping: 'Frete grátis',
};

const EMPTY_FORM = {
  code: '',
  kind: 'percent' as CouponKind,
  value: '',
  minSubtotal: '',
  expires: '',
  firstPurchase: false,
};

const toReais = (cents: number | null): string => (cents === null ? '' : (cents / 100).toFixed(2));
const toCents = (reais: string): number | null => {
  const n = Number(reais.replace(',', '.'));
  return reais.trim() === '' || !Number.isFinite(n) || n < 0 ? null : Math.round(n * 100);
};

export function describeCoupon(c: Coupon): string {
  const value =
    c.kind === 'percent'
      ? `${(c.percentBps ?? 0) / 100}% off`
      : c.kind === 'fixed'
        ? `R$ ${toReais(c.fixedCents)} off`
        : 'frete grátis';
  const extras = [
    c.firstPurchaseOnly ? '1ª compra' : null,
    c.minSubtotalCents ? `mín. R$ ${toReais(c.minSubtotalCents)}` : null,
    c.expiresAt ? `até ${new Date(c.expiresAt).toLocaleDateString('pt-BR')}` : null,
  ].filter(Boolean);
  return [value, ...extras].join(' · ');
}

/** Aba do admin: frete grátis e cupons, sem precisar de deploy. */
export function StoreSettingsPanel({ showToast }: StoreSettingsPanelProps) {
  const [threshold, setThreshold] = useState('');
  const [freeShippingOn, setFreeShippingOn] = useState(true);
  const [coupons, setCoupons] = useState<Coupon[] | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [busy, setBusy] = useState(false);

  const fail = useCallback(
    (err: unknown) =>
      showToast(
        (err as { message?: string })?.message?.includes('does not exist')
          ? 'Rode a migração 20261203000000_store_settings.sql no Supabase.'
          : 'Não foi possível salvar. Confira se você é admin.',
        'error',
      ),
    [showToast],
  );

  const load = useCallback(async () => {
    const cents = await settingsService.getFreeShippingThresholdCents();
    setFreeShippingOn(cents !== null);
    setThreshold(toReais(cents));
    try {
      setCoupons(await settingsService.listCoupons());
    } catch (err) {
      setCoupons([]);
      fail(err);
    }
  }, [fail]);

  useEffect(() => {
    void load();
  }, [load]);

  const run = async (action: () => Promise<void>, ok: string): Promise<boolean> => {
    setBusy(true);
    try {
      await action();
      showToast(ok, 'success');
      await load();
      return true;
    } catch (err) {
      fail(err);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const saveThreshold = () => {
    const cents = freeShippingOn ? toCents(threshold) : null;
    if (freeShippingOn && cents === null) {
      showToast('Informe o valor mínimo para o frete grátis.', 'error');
      return;
    }
    void run(() => settingsService.setFreeShippingThresholdCents(cents), 'Frete grátis atualizado.');
  };

  const saveCoupon = async () => {
    const code = form.code.trim().toUpperCase();
    if (!COUPON_CODE_PATTERN.test(code)) {
      showToast('Código: 3 a 32 letras maiúsculas, números, _ ou -.', 'error');
      return;
    }
    const value = Number(form.value.replace(',', '.'));
    if (form.kind !== 'free_shipping' && !(value > 0)) {
      showToast('Informe o valor do desconto.', 'error');
      return;
    }
    if (form.kind === 'percent' && value > 100) {
      showToast('O percentual vai até 100.', 'error');
      return;
    }
    const coupon: Coupon = {
      code,
      kind: form.kind,
      percentBps: form.kind === 'percent' ? Math.round(value * 100) : null,
      fixedCents: form.kind === 'fixed' ? Math.round(value * 100) : null,
      firstPurchaseOnly: form.firstPurchase,
      minSubtotalCents: toCents(form.minSubtotal),
      expiresAt: form.expires ? new Date(`${form.expires}T23:59:59-03:00`).toISOString() : null,
      active: true,
    };
    if (await run(() => settingsService.saveCoupon(coupon), `Cupom ${code} salvo.`)) setForm(EMPTY_FORM);
  };

  return (
    <div className="space-y-8">
      <section className="space-y-3 border border-line bg-ink-2 p-6">
        <h2 className="font-display text-lg uppercase tracking-[0.08em] text-paper">Frete grátis</h2>
        <label className="flex items-center gap-2 text-sm text-paper-2">
          <input type="checkbox" checked={freeShippingOn} onChange={e => setFreeShippingOn(e.target.checked)} />
          Oferecer frete grátis
        </label>
        {freeShippingOn && (
          <label className="block max-w-xs text-sm text-mute">
            A partir de (R$)
            <input
              value={threshold}
              onChange={e => setThreshold(e.target.value)}
              inputMode="decimal"
              className={`${INPUT} mt-1`}
            />
          </label>
        )}
        <button type="button" onClick={saveThreshold} disabled={busy} className={`${BUTTON} bg-paper text-ink`}>
          Salvar
        </button>
      </section>

      <section className="space-y-4 border border-line bg-ink-2 p-6">
        <h2 className="font-display text-lg uppercase tracking-[0.08em] text-paper">Novo cupom</h2>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="text-sm text-mute">
            Código
            <input
              value={form.code}
              onChange={e => setForm({ ...form, code: e.target.value.toUpperCase().slice(0, 32) })}
              placeholder="VITTA10"
              className={`${INPUT} mt-1 font-mono`}
            />
          </label>
          <label className="text-sm text-mute">
            Tipo
            <select
              value={form.kind}
              onChange={e => setForm({ ...form, kind: e.target.value as CouponKind })}
              className={`${INPUT} mt-1`}
            >
              {(Object.keys(KIND_LABEL) as CouponKind[]).map(k => (
                <option key={k} value={k}>
                  {KIND_LABEL[k]}
                </option>
              ))}
            </select>
          </label>
          {form.kind !== 'free_shipping' && (
            <label className="text-sm text-mute">
              {form.kind === 'percent' ? 'Percentual (%)' : 'Valor (R$)'}
              <input
                value={form.value}
                onChange={e => setForm({ ...form, value: e.target.value })}
                inputMode="decimal"
                className={`${INPUT} mt-1`}
              />
            </label>
          )}
          <label className="text-sm text-mute">
            Compra mínima (R$, opcional)
            <input
              value={form.minSubtotal}
              onChange={e => setForm({ ...form, minSubtotal: e.target.value })}
              inputMode="decimal"
              className={`${INPUT} mt-1`}
            />
          </label>
          <label className="text-sm text-mute">
            Válido até (opcional)
            <input
              type="date"
              value={form.expires}
              onChange={e => setForm({ ...form, expires: e.target.value })}
              className={`${INPUT} mt-1`}
            />
          </label>
          <label className="flex items-center gap-2 self-end pb-2 text-sm text-paper-2">
            <input
              type="checkbox"
              checked={form.firstPurchase}
              onChange={e => setForm({ ...form, firstPurchase: e.target.checked })}
            />
            Só na primeira compra
          </label>
        </div>
        <button type="button" onClick={() => void saveCoupon()} disabled={busy} className={`${BUTTON} bg-paper text-ink`}>
          Salvar cupom
        </button>
      </section>

      <section className="space-y-3">
        <h3 className="font-display text-sm uppercase tracking-[0.08em] text-paper">Cupons ({coupons?.length ?? 0})</h3>
        {coupons && coupons.length === 0 && <p className="text-sm text-mute">Nenhum cupom cadastrado.</p>}
        {coupons && coupons.length > 0 && (
          <ul className="divide-y divide-line border border-line">
            {coupons.map(c => (
              <li key={c.code} className="flex flex-col gap-2 p-4 text-sm sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="font-mono text-paper">
                    {c.code} {!c.active && <span className="text-mute">(desativado)</span>}
                  </p>
                  <p className="text-mute">{describeCoupon(c)}</p>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void run(
                        () => settingsService.saveCoupon({ ...c, active: !c.active }),
                        c.active ? `Cupom ${c.code} desativado.` : `Cupom ${c.code} ativado.`,
                      )
                    }
                    className={`${BUTTON} border border-line-strong text-paper`}
                  >
                    {c.active ? 'Desativar' : 'Ativar'}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    aria-label={`Excluir ${c.code}`}
                    onClick={() => void run(() => settingsService.deleteCoupon(c.code), `Cupom ${c.code} excluído.`)}
                    className={`${BUTTON} border border-line-strong text-paper`}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
