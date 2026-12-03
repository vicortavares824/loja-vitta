/**
 * Avaliações de produtos (tabela product_reviews + RPCs da migração 20261202000000).
 * Leitura pública só das aprovadas (RLS); escrita sempre pelas RPCs, que conferem compra
 * entregue (cliente) ou is_admin() (moderação).
 */
import { supabase } from '../config/supabase';

export type ReviewStatus = 'pending' | 'approved' | 'rejected';

export interface ProductReview {
  id: string;
  rating: number;
  comment: string | null;
  authorName: string;
  createdAt: string;
}

export interface AdminReview extends ProductReview {
  productId: string;
  productName: string | null;
  status: ReviewStatus;
}

export interface MyReviewStatus {
  /** Tem pedido entregue com o produto. */
  eligible: boolean;
  /** Avaliação já enviada (qualquer status), ou null. */
  review: { rating: number; comment: string | null; status: ReviewStatus } | null;
}

export const REVIEW_COMMENT_MAX = 1000;
const LIST_LIMIT = 30;

/** Mensagens das exceções das RPCs para o cliente. */
const RPC_ERRORS: Record<string, string> = {
  UNAUTHENTICATED: 'Entre na sua conta para avaliar.',
  NOT_ELIGIBLE: 'Só quem recebeu este produto pode avaliar.',
  INVALID_RATING: 'Escolha de 1 a 5 estrelas.',
  COMMENT_TOO_LONG: `O comentário pode ter até ${REVIEW_COMMENT_MAX} caracteres.`,
  FORBIDDEN: 'Acesso restrito ao administrador.',
};

export function reviewErrorMessage(err: unknown): string {
  const message = err instanceof Error ? err.message : String((err as { message?: unknown })?.message ?? '');
  const key = Object.keys(RPC_ERRORS).find(k => message.includes(k));
  return key ? RPC_ERRORS[key] : 'Não foi possível concluir. Tente novamente.';
}

function toReview(row: Record<string, unknown>): ProductReview {
  return {
    id: String(row.id),
    rating: Number(row.rating),
    comment: (row.comment as string | null) ?? null,
    authorName: String(row.author_name ?? 'Cliente'),
    createdAt: String(row.created_at),
  };
}

export const reviewService = {
  /** Avaliações aprovadas do produto, mais recentes primeiro. */
  async listApproved(productId: string): Promise<ProductReview[]> {
    const { data, error } = await supabase
      .from('product_reviews')
      .select('id, rating, comment, author_name, created_at')
      .eq('product_id', productId)
      .eq('status', 'approved')
      .order('created_at', { ascending: false })
      .limit(LIST_LIMIT);
    if (error) throw error;
    return ((data ?? []) as Array<Record<string, unknown>>).map(toReview);
  },

  /** Se o cliente logado pode avaliar e o que já enviou. Sem login: não elegível. */
  async myStatus(productId: string): Promise<MyReviewStatus> {
    const { data: session } = await supabase.auth.getSession();
    if (!session?.session) return { eligible: false, review: null };
    const { data, error } = await supabase.rpc('my_review_status', { p_product_id: productId });
    if (error) throw error;
    const row = (Array.isArray(data) ? data[0] : data) as
      | { eligible: boolean; rating: number | null; comment: string | null; status: ReviewStatus | null }
      | undefined;
    if (!row) return { eligible: false, review: null };
    return {
      eligible: row.eligible === true,
      review: row.rating ? { rating: row.rating, comment: row.comment, status: row.status ?? 'pending' } : null,
    };
  },

  /** Envia ou edita a avaliação (volta para moderação). */
  async submit(productId: string, rating: number, comment: string): Promise<void> {
    const { error } = await supabase.rpc('submit_product_review', {
      p_product_id: productId,
      p_rating: rating,
      p_comment: comment.trim().slice(0, REVIEW_COMMENT_MAX),
    });
    if (error) throw error;
  },

  /** Admin: avaliações por status, com o nome do produto. */
  async listForModeration(status: ReviewStatus = 'pending'): Promise<AdminReview[]> {
    const { data, error } = await supabase
      .from('product_reviews')
      .select('id, product_id, rating, comment, author_name, created_at, status, products(name)')
      .eq('status', status)
      .order('created_at', { ascending: true })
      .limit(100);
    if (error) throw error;
    return ((data ?? []) as Array<Record<string, unknown>>).map(row => ({
      ...toReview(row),
      productId: String(row.product_id),
      productName: ((row.products as { name?: string } | null)?.name) ?? null,
      status: row.status as ReviewStatus,
    }));
  },

  async moderate(reviewId: string, status: 'approved' | 'rejected'): Promise<void> {
    const { error } = await supabase.rpc('moderate_product_review', { p_review_id: reviewId, p_status: status });
    if (error) throw error;
  },
};
