import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const listApproved = vi.fn();
const myStatus = vi.fn();
const submit = vi.fn();

vi.mock('../../services/reviewService', async importOriginal => {
  const actual = await importOriginal<typeof import('../../services/reviewService')>();
  return {
    ...actual,
    reviewService: { ...actual.reviewService, listApproved, myStatus, submit },
  };
});

const { ProductReviews } = await import('../../components/reviews/ProductReviews');
const { reviewErrorMessage } = await import('../../services/reviewService');

const product = { id: 'p1', rating: 4.5, reviewsCount: 2 };
const approved = [
  { id: 'r1', rating: 5, comment: 'Caimento perfeito', authorName: 'Ana', createdAt: '2026-11-20T10:00:00Z' },
  { id: 'r2', rating: 4, comment: null, authorName: 'Bruno', createdAt: '2026-11-21T10:00:00Z' },
];

beforeEach(() => {
  listApproved.mockReset().mockResolvedValue(approved);
  myStatus.mockReset().mockResolvedValue({ eligible: false, review: null });
  submit.mockReset().mockResolvedValue(undefined);
});

describe('ProductReviews', () => {
  it('lists approved reviews with the average', async () => {
    render(<ProductReviews product={product} />);
    expect(await screen.findByText('Caimento perfeito')).toBeInTheDocument();
    expect(screen.getByText('Ana')).toBeInTheDocument();
    expect(screen.getByText(/4\.5 · 2 avaliações/)).toBeInTheDocument();
  });

  it('hides the form from customers who did not receive the product', async () => {
    render(<ProductReviews product={product} />);
    await screen.findByText('Caimento perfeito');
    expect(screen.queryByRole('radiogroup', { name: 'Sua nota' })).not.toBeInTheDocument();
  });

  it('lets an eligible customer rate and send', async () => {
    myStatus.mockResolvedValue({ eligible: true, review: null });
    render(<ProductReviews product={product} />);

    fireEvent.click(await screen.findByRole('radio', { name: '4 estrelas' }));
    fireEvent.change(screen.getByLabelText('Comentário (opcional)'), { target: { value: 'Muito bom' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar avaliação' }));

    await waitFor(() => expect(submit).toHaveBeenCalledWith('p1', 4, 'Muito bom'));
    expect(await screen.findByText(/em análise/)).toBeInTheDocument();
  });

  it('asks for stars before sending', async () => {
    myStatus.mockResolvedValue({ eligible: true, review: null });
    render(<ProductReviews product={product} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Enviar avaliação' }));
    expect(screen.getByText('Escolha de 1 a 5 estrelas.')).toBeInTheDocument();
    expect(submit).not.toHaveBeenCalled();
  });

  it('shows an empty state when there are no reviews', async () => {
    listApproved.mockResolvedValue([]);
    render(<ProductReviews product={{ id: 'p2', rating: 0, reviewsCount: 0 }} />);
    expect(await screen.findByText(/Ainda sem avaliações/)).toBeInTheDocument();
  });
});

describe('reviewErrorMessage', () => {
  it('maps RPC exceptions to friendly messages', () => {
    expect(reviewErrorMessage(new Error('NOT_ELIGIBLE'))).toBe('Só quem recebeu este produto pode avaliar.');
    expect(reviewErrorMessage({ message: 'P0001: UNAUTHENTICATED' })).toBe('Entre na sua conta para avaliar.');
    expect(reviewErrorMessage(new Error('boom'))).toBe('Não foi possível concluir. Tente novamente.');
  });
});
