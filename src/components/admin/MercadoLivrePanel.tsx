import { useCallback, useEffect, useState } from 'react';
import { ExternalLink, Link2, Loader2, Plug, RefreshCw, Trash2 } from 'lucide-react';
import { checkoutService, CheckoutError, CHECKOUT_ERROR_MESSAGES_PT } from '../../services/checkoutService';
import type { MlAdminRequest, MlStatusView } from '../../types/mercadolivre';

export interface MercadoLivrePanelProps {
  products: Array<{ id: string | number; name: string }>;
  showToast: (message: string, type?: 'success' | 'info' | 'error') => void;
}

type Busy = MlAdminRequest['action'] | null;

const BUTTON =
  'min-h-[40px] inline-flex items-center justify-center gap-2 px-4 rounded-[2px] font-display text-[12px] uppercase tracking-[0.08em] disabled:opacity-40';
const INPUT = 'min-h-[40px] w-full bg-ink border border-line-strong rounded-[2px] px-3 text-sm text-paper';

const STATUS_LABEL: Record<string, string> = {
  active: 'Ativo',
  paused: 'Pausado',
  closed: 'Encerrado',
  under_review: 'Em revisão',
  inactive: 'Inativo',
};

function errorMessage(err: unknown): string {
  return err instanceof CheckoutError ? err.message : CHECKOUT_ERROR_MESSAGES_PT.INTERNAL_ERROR;
}

/** Aba do admin: conta do Mercado Livre, anúncios vinculados e sincronização de estoque. */
export function MercadoLivrePanel({ products, showToast }: MercadoLivrePanelProps) {
  const [status, setStatus] = useState<MlStatusView | null>(null);
  const [busy, setBusy] = useState<Busy>('status');
  const [productId, setProductId] = useState('');
  const [itemRef, setItemRef] = useState('');

  const run = useCallback(
    async (body: MlAdminRequest, success?: string): Promise<boolean> => {
      setBusy(body.action);
      try {
        const res = await checkoutService.mercadoLivre(body);
        if ('url' in res) {
          window.location.assign(res.url);
          return true;
        }
        setStatus(res);
        if (success) showToast(success, 'success');
        return true;
      } catch (err) {
        showToast(errorMessage(err), 'error');
        return false;
      } finally {
        setBusy(null);
      }
    },
    [showToast],
  );

  // Status inicial + aviso do retorno do OAuth (?ml=connected | ?ml=error).
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const outcome = params.get('ml');
    if (outcome) {
      showToast(
        outcome === 'connected' ? 'Conta do Mercado Livre conectada.' : 'Não foi possível conectar ao Mercado Livre.',
        outcome === 'connected' ? 'success' : 'error',
      );
      params.delete('ml');
      const query = params.toString();
      window.history.replaceState({}, '', `${window.location.pathname}${query ? `?${query}` : ''}`);
    }
    void run({ action: 'status' });
  }, [run, showToast]);

  const link = async () => {
    if (!productId || !itemRef.trim()) {
      showToast('Escolha o produto e cole o link ou o código do anúncio (MLB...).', 'error');
      return;
    }
    const ok = await run({ action: 'link', productId, item: itemRef.trim() }, 'Anúncio vinculado e estoque enviado.');
    if (ok) setItemRef('');
  };

  if (!status) {
    return (
      <p className="flex items-center gap-2 text-sm text-mute">
        <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" /> Carregando Mercado Livre...
      </p>
    );
  }

  if (!status.configured) {
    return (
      <section className="space-y-3 border border-line bg-ink-2 p-6 text-sm text-paper-2">
        <h2 className="font-display text-lg uppercase tracking-[0.08em] text-paper">Mercado Livre</h2>
        <p>
          A integração ainda não está configurada. Cadastre <code>ML_CLIENT_ID</code>, <code>ML_CLIENT_SECRET</code> e{' '}
          <code>ML_REDIRECT_URI</code> na Vercel e faça redeploy.
        </p>
      </section>
    );
  }

  return (
    <div className="space-y-8">
      {/* Conta */}
      <section className="flex flex-col gap-4 border border-line bg-ink-2 p-6 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="font-display text-lg uppercase tracking-[0.08em] text-paper">Mercado Livre</h2>
          <p className="text-sm text-mute">
            {status.connected ? `Conectado como ${status.nickname ?? 'vendedor'}` : 'Nenhuma conta conectada.'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void run({ action: 'connect' })}
            disabled={busy !== null}
            className={`${BUTTON} ${status.connected ? 'border border-line-strong text-paper' : 'bg-paper text-ink'}`}
          >
            <Plug className="h-4 w-4" aria-hidden="true" />
            {status.connected ? 'Reconectar' : 'Conectar Mercado Livre'}
          </button>
          {status.connected && (
            <button
              type="button"
              onClick={() => void run({ action: 'sync' }, 'Estoque enviado para todos os anúncios.')}
              disabled={busy !== null}
              className={`${BUTTON} bg-paper text-ink`}
            >
              <RefreshCw className={`h-4 w-4 ${busy === 'sync' ? 'motion-safe:animate-spin' : ''}`} aria-hidden="true" />
              Sincronizar estoque
            </button>
          )}
        </div>
      </section>

      {status.connected && (
        <>
          {/* Vincular */}
          <section className="space-y-3 border border-line bg-ink-2 p-6">
            <h3 className="font-display text-sm uppercase tracking-[0.08em] text-paper">Vincular anúncio</h3>
            <p className="text-sm text-mute">
              Crie o anúncio no Mercado Livre e cole aqui o link ou o código (MLB...). O estoque do site passa a valer
              para o anúncio.
            </p>
            <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
              <label className="sr-only" htmlFor="ml-product">
                Produto da loja
              </label>
              <select id="ml-product" value={productId} onChange={e => setProductId(e.target.value)} className={INPUT}>
                <option value="">Produto da loja...</option>
                {products.map(p => (
                  <option key={String(p.id)} value={String(p.id)}>
                    {p.name}
                  </option>
                ))}
              </select>
              <label className="sr-only" htmlFor="ml-item">
                Link ou código do anúncio
              </label>
              <input
                id="ml-item"
                value={itemRef}
                onChange={e => setItemRef(e.target.value.slice(0, 300))}
                placeholder="https://produto.mercadolivre.com.br/MLB-..."
                className={INPUT}
              />
              <button
                type="button"
                onClick={() => void link()}
                disabled={busy !== null}
                className={`${BUTTON} bg-paper text-ink`}
              >
                {busy === 'link' ? (
                  <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" />
                ) : (
                  <Link2 className="h-4 w-4" aria-hidden="true" />
                )}
                Vincular
              </button>
            </div>
          </section>

          {/* Anúncios vinculados */}
          <section className="space-y-3">
            <h3 className="font-display text-sm uppercase tracking-[0.08em] text-paper">
              Anúncios vinculados ({status.listings.length})
            </h3>
            {status.listings.length === 0 ? (
              <p className="text-sm text-mute">Nenhum anúncio vinculado ainda.</p>
            ) : (
              <ul className="divide-y divide-line border border-line">
                {status.listings.map(l => (
                  <li key={l.id} className="flex flex-col gap-2 p-4 text-sm sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0 space-y-1">
                      <p className="truncate text-paper">{l.productName ?? 'Produto removido'}</p>
                      <p className="truncate text-mute">
                        {l.mlItemId} · {l.title ?? ''} · {STATUS_LABEL[l.mlStatus ?? ''] ?? l.mlStatus ?? '—'} · estoque{' '}
                        {l.productStock}
                      </p>
                      <p className={l.lastSyncError ? 'text-red-300' : 'text-mute'}>
                        {l.lastSyncError
                          ? `Erro na última sincronização: ${l.lastSyncError}`
                          : l.lastSyncedAt
                            ? `Sincronizado em ${new Date(l.lastSyncedAt).toLocaleString('pt-BR')}`
                            : 'Ainda não sincronizado'}
                      </p>
                    </div>
                    <div className="flex shrink-0 gap-2">
                      {l.permalink && (
                        <a
                          href={l.permalink}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={`${BUTTON} border border-line-strong text-paper`}
                        >
                          <ExternalLink className="h-4 w-4" aria-hidden="true" /> Ver
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() => void run({ action: 'unlink', listingId: l.id }, 'Anúncio desvinculado.')}
                        disabled={busy !== null}
                        aria-label={`Desvincular ${l.mlItemId}`}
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
        </>
      )}
    </div>
  );
}
