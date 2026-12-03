import { useMemo, useState } from 'react';
import { CheckCircle2, Loader2, Minus, Plus, Printer, Search, Trash2 } from 'lucide-react';
import type { Order, Product } from '../../types/ecommerce';
import {
  POS_PAYMENT_OPTIONS,
  availableStock,
  buildPosOrder,
  cartSubtotal,
  createPosSale,
  lineKey,
  quantityInCart,
  roundMoney,
  syncMercadoLivreStock,
  type PosCartLine,
  type PosPayment,
} from '../../services/posService';
import { openReceipt } from '../../services/receipt';

export interface PosPanelProps {
  products: Product[];
  showToast: (message: string, type?: 'success' | 'info' | 'error') => void;
  /** Recarrega produtos e pedidos do painel depois da venda. */
  onSaleComplete?: () => void;
}

interface Pick {
  color: string;
  size: string;
}

const MAX_RESULTS = 30;
const BUTTON =
  'min-h-[40px] inline-flex items-center justify-center gap-2 px-4 rounded-[2px] font-display text-[12px] uppercase tracking-[0.08em] disabled:opacity-40';
const INPUT = 'min-h-[40px] w-full bg-ink border border-line-strong rounded-[2px] px-3 text-sm text-paper';
const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

const normalize = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Aba do admin: venda presencial (feira/loja física) que baixa o mesmo estoque do site e do Mercado Livre. */
export function PosPanel({ products, showToast, onSaleComplete }: PosPanelProps) {
  const [query, setQuery] = useState('');
  const [picks, setPicks] = useState<Record<string, Pick>>({});
  const [lines, setLines] = useState<PosCartLine[]>([]);
  const [customerName, setCustomerName] = useState('');
  const [discountText, setDiscountText] = useState('');
  const [payment, setPayment] = useState<PosPayment>('cash');
  const [submitting, setSubmitting] = useState(false);
  const [lastOrder, setLastOrder] = useState<Order | null>(null);

  const results = useMemo(() => {
    const q = normalize(query.trim());
    const list = q ? products.filter(p => normalize(p.name).includes(q)) : products;
    return list.slice(0, MAX_RESULTS);
  }, [products, query]);

  const subtotal = cartSubtotal(lines);
  const discount = roundMoney(Math.max(0, Number(discountText.replace(',', '.')) || 0));
  const discountInvalid = discount > subtotal;
  const total = roundMoney(subtotal - Math.min(discount, subtotal));

  const pickFor = (p: Product): Pick =>
    picks[String(p.id)] ?? { color: p.colors?.[0]?.name ?? '', size: p.sizes?.[0] ?? '' };

  const setPick = (p: Product, patch: Partial<Pick>) =>
    setPicks(prev => ({ ...prev, [String(p.id)]: { ...pickFor(p), ...patch } }));

  const remaining = (p: Product) => availableStock(p) - quantityInCart(lines, p.id);

  const addToCart = (p: Product) => {
    if (remaining(p) < 1) {
      showToast(`Sem estoque disponível de ${p.name}.`, 'error');
      return;
    }
    const { color, size } = pickFor(p);
    const key = lineKey(p.id, color, size);
    setLastOrder(null);
    setLines(prev =>
      prev.some(l => l.key === key)
        ? prev.map(l => (l.key === key ? { ...l, quantity: l.quantity + 1 } : l))
        : [...prev, { key, product: p, quantity: 1, color, size }],
    );
  };

  const changeQuantity = (line: PosCartLine, delta: number) => {
    if (delta > 0 && remaining(line.product) < 1) {
      showToast(`Estoque máximo de ${line.product.name} atingido.`, 'info');
      return;
    }
    setLines(prev =>
      prev
        .map(l => (l.key === line.key ? { ...l, quantity: l.quantity + delta } : l))
        .filter(l => l.quantity > 0),
    );
  };

  const removeLine = (key: string) => setLines(prev => prev.filter(l => l.key !== key));

  const finishSale = async () => {
    if (lines.length === 0 || discountInvalid || submitting) return;
    setSubmitting(true);
    const input = { lines, payment, customerName, discount };
    try {
      const orderId = await createPosSale(input);
      setLastOrder(buildPosOrder(orderId, input, ''));
      setLines([]);
      setCustomerName('');
      setDiscountText('');
      showToast('Venda registrada e estoque atualizado.', 'success');
      onSaleComplete?.();
      void syncMercadoLivreStock();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Não foi possível registrar a venda.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const printReceipt = () => {
    if (lastOrder && !openReceipt(lastOrder)) {
      showToast('Permita pop-ups para abrir o recibo.', 'error');
    }
  };

  return (
    <div className="grid gap-8 lg:grid-cols-[1fr_380px]">
      {/* Produtos */}
      <section aria-label="Produtos" className="space-y-4">
        <label className="relative block">
          <span className="sr-only">Buscar produto</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-mute" aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Buscar produto pelo nome"
            className={`${INPUT} pl-9`}
          />
        </label>
        {results.length === 0 && <p className="text-sm text-mute">Nenhum produto encontrado.</p>}
        <ul className="divide-y divide-line border border-line">
          {results.map(p => {
            const pick = pickFor(p);
            const left = remaining(p);
            return (
              <li key={p.id} className="flex flex-wrap items-center gap-3 bg-ink-2 p-3">
                {p.images?.[0] && <img src={p.images[0]} alt="" className="h-12 w-12 rounded-[2px] object-cover" />}
                <div className="min-w-[140px] flex-1">
                  <p className="text-sm text-paper">{p.name}</p>
                  <p className="text-xs text-mute">
                    {brl(Number(p.price))} · {left > 0 ? `${left} em estoque` : 'Sem estoque'}
                  </p>
                </div>
                {p.colors?.length > 0 && (
                  <select
                    aria-label={`Cor de ${p.name}`}
                    value={pick.color}
                    onChange={e => setPick(p, { color: e.target.value })}
                    className={`${INPUT} w-auto`}
                  >
                    {p.colors.map(c => (
                      <option key={c.name} value={c.name}>{c.name}</option>
                    ))}
                  </select>
                )}
                {p.sizes?.length > 0 && (
                  <select
                    aria-label={`Tamanho de ${p.name}`}
                    value={pick.size}
                    onChange={e => setPick(p, { size: e.target.value })}
                    className={`${INPUT} w-auto`}
                  >
                    {p.sizes.map(s => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                )}
                <button
                  type="button"
                  onClick={() => addToCart(p)}
                  disabled={left < 1}
                  aria-label={`Adicionar ${p.name}`}
                  className={`${BUTTON} bg-paper text-ink`}
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  Adicionar
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      {/* Carrinho */}
      <section aria-label="Venda" className="space-y-5 border border-line bg-ink-2 p-5 lg:sticky lg:top-24 lg:self-start">
        <h2 className="font-display text-lg uppercase tracking-[0.08em] text-paper">Venda presencial</h2>

        {lastOrder && (
          <div role="status" className="space-y-3 border border-line-strong p-4">
            <p className="flex items-center gap-2 text-sm text-paper">
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              Venda #{lastOrder.id.slice(0, 8)} registrada · {brl(lastOrder.totalAmount)}
            </p>
            <button type="button" onClick={printReceipt} className={`${BUTTON} w-full border border-line-strong text-paper`}>
              <Printer className="h-4 w-4" aria-hidden="true" />
              Recibo
            </button>
          </div>
        )}

        {lines.length === 0 ? (
          <p className="text-sm text-mute">Carrinho vazio. Adicione produtos ao lado.</p>
        ) : (
          <ul className="divide-y divide-line">
            {lines.map(l => (
              <li key={l.key} className="flex items-center gap-2 py-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm text-paper">{l.product.name}</p>
                  <p className="text-xs text-mute">
                    {[l.color, l.size].filter(Boolean).join(' / ')} · {brl(roundMoney(Number(l.product.price) * l.quantity))}
                  </p>
                </div>
                <button type="button" aria-label={`Diminuir ${l.product.name}`} onClick={() => changeQuantity(l, -1)} className="p-2 text-mute hover:text-paper">
                  <Minus className="h-4 w-4" aria-hidden="true" />
                </button>
                <span aria-label={`Quantidade de ${l.product.name}`} className="w-6 text-center text-sm text-paper">{l.quantity}</span>
                <button type="button" aria-label={`Aumentar ${l.product.name}`} onClick={() => changeQuantity(l, 1)} className="p-2 text-mute hover:text-paper">
                  <Plus className="h-4 w-4" aria-hidden="true" />
                </button>
                <button type="button" aria-label={`Remover ${l.product.name}`} onClick={() => removeLine(l.key)} className="p-2 text-mute hover:text-paper">
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}

        <label className="block space-y-1">
          <span className="eyebrow">Cliente (opcional)</span>
          <input value={customerName} onChange={e => setCustomerName(e.target.value)} maxLength={120} className={INPUT} />
        </label>
        <label className="block space-y-1">
          <span className="eyebrow">Desconto em R$ (opcional)</span>
          <input
            inputMode="decimal"
            value={discountText}
            onChange={e => setDiscountText(e.target.value)}
            placeholder="0,00"
            aria-invalid={discountInvalid}
            className={INPUT}
          />
          {discountInvalid && <span className="text-xs text-paper">O desconto é maior que o subtotal.</span>}
        </label>

        <fieldset className="space-y-2">
          <legend className="eyebrow mb-1">Pagamento</legend>
          {POS_PAYMENT_OPTIONS.map(opt => (
            <label key={opt.id} className="flex items-center gap-2 text-sm text-paper">
              <input type="radio" name="pos-payment" value={opt.id} checked={payment === opt.id} onChange={() => setPayment(opt.id)} />
              {opt.label}
            </label>
          ))}
        </fieldset>

        <dl className="space-y-1 border-t border-line pt-4 text-sm">
          <div className="flex justify-between text-mute"><dt>Subtotal</dt><dd>{brl(subtotal)}</dd></div>
          {discount > 0 && <div className="flex justify-between text-mute"><dt>Desconto</dt><dd>- {brl(Math.min(discount, subtotal))}</dd></div>}
          <div className="flex justify-between font-display text-lg text-paper"><dt>Total</dt><dd>{brl(total)}</dd></div>
        </dl>

        <button
          type="button"
          onClick={() => void finishSale()}
          disabled={lines.length === 0 || discountInvalid || submitting}
          className={`${BUTTON} w-full bg-paper text-ink`}
        >
          {submitting && <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" />}
          Finalizar venda
        </button>
      </section>
    </div>
  );
}
