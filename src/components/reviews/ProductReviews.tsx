import { useEffect, useState } from 'react';
import { Star } from 'lucide-react';
import type { Product } from '../../types/ecommerce';
import {
  REVIEW_COMMENT_MAX,
  reviewErrorMessage,
  reviewService,
  type MyReviewStatus,
  type ProductReview,
} from '../../services/reviewService';

const STAR_COUNT = 5;
const STATUS_TEXT: Record<string, string> = {
  pending: 'Sua avaliação está em análise e aparece aqui depois de aprovada.',
  approved: 'Obrigado! Sua avaliação está publicada.',
  rejected: 'Sua avaliação não foi publicada. Você pode editar e reenviar.',
};

/** Estrelas só para leitura (com texto para leitores de tela). */
export function StarRow({ value, size = 'h-3.5 w-3.5' }: { value: number; size?: string }) {
  return (
    <span className="inline-flex items-center gap-0.5" role="img" aria-label={`${value.toFixed(1)} de 5 estrelas`}>
      {Array.from({ length: STAR_COUNT }, (_, i) => (
        <Star
          key={i}
          aria-hidden="true"
          strokeWidth={1.5}
          className={`${size} ${i < Math.round(value) ? 'fill-paper text-paper' : 'text-mute'}`}
        />
      ))}
    </span>
  );
}

/** Escolha de 1 a 5 estrelas (radiogroup acessível). */
export function StarInput({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  return (
    <div role="radiogroup" aria-label="Sua nota" className="flex gap-1">
      {Array.from({ length: STAR_COUNT }, (_, i) => {
        const n = i + 1;
        return (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={value === n}
            aria-label={`${n} ${n === 1 ? 'estrela' : 'estrelas'}`}
            onClick={() => onChange(n)}
            className="flex h-11 w-11 items-center justify-center"
          >
            <Star strokeWidth={1.5} className={`h-6 w-6 ${n <= value ? 'fill-paper text-paper' : 'text-mute'}`} />
          </button>
        );
      })}
    </div>
  );
}

interface ReviewFormProps {
  productId: string;
  status: MyReviewStatus;
  onSent: () => void;
}

function ReviewForm({ productId, status, onSent }: ReviewFormProps) {
  const [rating, setRating] = useState(status.review?.rating ?? 0);
  const [comment, setComment] = useState(status.review?.comment ?? '');
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState<string | null>(status.review ? STATUS_TEXT[status.review.status] : null);

  const send = async () => {
    if (rating < 1) {
      setMessage('Escolha de 1 a 5 estrelas.');
      return;
    }
    setSending(true);
    try {
      await reviewService.submit(productId, rating, comment);
      setMessage(STATUS_TEXT.pending);
      onSent();
    } catch (err) {
      setMessage(reviewErrorMessage(err));
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="space-y-3 border border-line p-4">
      <p className="eyebrow">{status.review ? 'Sua avaliação' : 'Avalie esta peça'}</p>
      <StarInput value={rating} onChange={setRating} />
      <label htmlFor={`review-${productId}`} className="sr-only">
        Comentário (opcional)
      </label>
      <textarea
        id={`review-${productId}`}
        value={comment}
        onChange={e => setComment(e.target.value.slice(0, REVIEW_COMMENT_MAX))}
        rows={3}
        placeholder="Conte como ficou o caimento, o tecido, o tamanho... (opcional)"
        className="w-full border border-line-strong bg-ink px-3 py-2 text-sm text-paper placeholder:text-mute"
      />
      <div className="flex items-center justify-between gap-3">
        <span className="text-xs text-mute tabular-nums">
          {comment.length}/{REVIEW_COMMENT_MAX}
        </span>
        <button type="button" onClick={() => void send()} disabled={sending} className="btn-primary">
          {sending ? 'Enviando...' : status.review ? 'Atualizar avaliação' : 'Enviar avaliação'}
        </button>
      </div>
      {message && (
        <p className="text-sm text-paper-2" aria-live="polite">
          {message}
        </p>
      )}
    </div>
  );
}

export interface ProductReviewsProps {
  product: Pick<Product, 'id' | 'rating' | 'reviewsCount'>;
}

/** Avaliações do produto: média, lista das aprovadas e formulário para quem recebeu a peça. */
export function ProductReviews({ product }: ProductReviewsProps) {
  const productId = String(product.id);
  const [reviews, setReviews] = useState<ProductReview[] | null>(null);
  const [status, setStatus] = useState<MyReviewStatus | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    Promise.all([reviewService.listApproved(productId), reviewService.myStatus(productId)])
      .then(([list, mine]) => {
        if (!active) return;
        setReviews(list);
        setStatus(mine);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [productId]);

  // Sem a tabela (migração ainda não aplicada) ou com o banco fora, a seção não aparece.
  if (failed) return null;

  const reload = () => {
    void reviewService
      .myStatus(productId)
      .then(setStatus)
      .catch(() => undefined);
  };

  return (
    <section aria-labelledby={`reviews-${productId}`} className="space-y-5 border-t border-line px-5 py-6 md:px-8">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h4 id={`reviews-${productId}`} className="font-display text-lg uppercase tracking-[-0.01em]">
          Avaliações
        </h4>
        {product.reviewsCount > 0 && (
          <span className="flex items-center gap-2 text-sm text-paper-2">
            <StarRow value={product.rating} />
            <span className="tabular-nums">
              {product.rating.toFixed(1)} · {product.reviewsCount}{' '}
              {product.reviewsCount === 1 ? 'avaliação' : 'avaliações'}
            </span>
          </span>
        )}
      </div>

      {status?.eligible && <ReviewForm productId={productId} status={status} onSent={reload} />}

      {reviews === null ? (
        <p className="text-sm text-mute">Carregando avaliações...</p>
      ) : reviews.length === 0 ? (
        <p className="text-sm text-mute">Ainda sem avaliações. Quem recebe a peça pode avaliar por aqui.</p>
      ) : (
        <ul className="divide-y divide-line">
          {reviews.map(r => (
            <li key={r.id} className="space-y-1.5 py-4">
              <div className="flex flex-wrap items-center gap-3">
                <StarRow value={r.rating} />
                <span className="eyebrow">{r.authorName}</span>
                <span className="text-xs text-mute">
                  {new Date(r.createdAt).toLocaleDateString('pt-BR')} · Compra verificada
                </span>
              </div>
              {r.comment && <p className="break-words text-[15px] leading-relaxed text-paper-2">{r.comment}</p>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
