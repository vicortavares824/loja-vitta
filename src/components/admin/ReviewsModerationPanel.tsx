import { useCallback, useEffect, useState } from 'react';
import { Check, Loader2, X } from 'lucide-react';
import { reviewErrorMessage, reviewService, type AdminReview, type ReviewStatus } from '../../services/reviewService';
import { StarRow } from '../reviews/ProductReviews';

export interface ReviewsModerationPanelProps {
  showToast: (message: string, type?: 'success' | 'info' | 'error') => void;
}

const TABS: Array<{ status: ReviewStatus; label: string }> = [
  { status: 'pending', label: 'Pendentes' },
  { status: 'approved', label: 'Aprovadas' },
  { status: 'rejected', label: 'Recusadas' },
];

const BUTTON =
  'min-h-[40px] inline-flex items-center justify-center gap-2 px-4 rounded-[2px] font-display text-[12px] uppercase tracking-[0.08em] disabled:opacity-40';

/** Aba do admin: aprovar ou recusar avaliações antes de aparecerem na loja. */
export function ReviewsModerationPanel({ showToast }: ReviewsModerationPanelProps) {
  const [status, setStatus] = useState<ReviewStatus>('pending');
  const [reviews, setReviews] = useState<AdminReview[] | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(
    async (which: ReviewStatus) => {
      setReviews(null);
      try {
        setReviews(await reviewService.listForModeration(which));
      } catch (err) {
        setReviews([]);
        showToast(reviewErrorMessage(err), 'error');
      }
    },
    [showToast],
  );

  useEffect(() => {
    void load(status);
  }, [load, status]);

  const moderate = async (review: AdminReview, next: 'approved' | 'rejected') => {
    setBusyId(review.id);
    try {
      await reviewService.moderate(review.id, next);
      setReviews(prev => (prev ?? []).filter(r => r.id !== review.id));
      showToast(next === 'approved' ? 'Avaliação publicada.' : 'Avaliação recusada.', 'success');
    } catch (err) {
      showToast(reviewErrorMessage(err), 'error');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div role="tablist" aria-label="Situação das avaliações" className="flex gap-2">
        {TABS.map(t => (
          <button
            key={t.status}
            type="button"
            role="tab"
            aria-selected={status === t.status}
            onClick={() => setStatus(t.status)}
            className={`${BUTTON} ${status === t.status ? 'bg-paper text-ink' : 'border border-line-strong text-paper'}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {reviews === null ? (
        <p className="flex items-center gap-2 text-sm text-mute">
          <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" /> Carregando...
        </p>
      ) : reviews.length === 0 ? (
        <p className="text-sm text-mute">Nenhuma avaliação aqui.</p>
      ) : (
        <ul className="divide-y divide-line border border-line">
          {reviews.map(r => (
            <li key={r.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0 space-y-1.5">
                <p className="text-paper">{r.productName ?? 'Produto removido'}</p>
                <div className="flex flex-wrap items-center gap-3">
                  <StarRow value={r.rating} />
                  <span className="eyebrow">{r.authorName}</span>
                  <span className="text-xs text-mute">{new Date(r.createdAt).toLocaleString('pt-BR')}</span>
                </div>
                {r.comment ? (
                  <p className="break-words text-sm text-paper-2">{r.comment}</p>
                ) : (
                  <p className="text-sm text-mute">Sem comentário.</p>
                )}
              </div>
              <div className="flex shrink-0 gap-2">
                {r.status !== 'approved' && (
                  <button
                    type="button"
                    onClick={() => void moderate(r, 'approved')}
                    disabled={busyId !== null}
                    className={`${BUTTON} bg-paper text-ink`}
                  >
                    <Check className="h-4 w-4" aria-hidden="true" /> Aprovar
                  </button>
                )}
                {r.status !== 'rejected' && (
                  <button
                    type="button"
                    onClick={() => void moderate(r, 'rejected')}
                    disabled={busyId !== null}
                    className={`${BUTTON} border border-line-strong text-paper`}
                  >
                    <X className="h-4 w-4" aria-hidden="true" /> Recusar
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
