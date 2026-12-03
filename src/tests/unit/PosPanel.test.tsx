import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { Product } from '../../types/ecommerce';

const createPosSale = vi.fn();
const syncMercadoLivreStock = vi.fn();
const openReceipt = vi.fn();

vi.mock('../../services/posService', async importOriginal => {
  const actual = await importOriginal<typeof import('../../services/posService')>();
  return {
    ...actual,
    createPosSale: (...args: unknown[]) => createPosSale(...args),
    syncMercadoLivreStock: () => syncMercadoLivreStock(),
  };
});
vi.mock('../../services/receipt', async importOriginal => {
  const actual = await importOriginal<typeof import('../../services/receipt')>();
  return { ...actual, openReceipt: (...args: unknown[]) => openReceipt(...args) };
});
vi.mock('../../config/supabase', () => ({ supabase: {} }));
vi.mock('../../services/checkoutService', () => ({ checkoutService: {} }));

import { PosPanel } from '../../components/admin/PosPanel';

const products = [
  {
    id: 'p1',
    name: 'Camiseta Básica',
    price: 40,
    images: [],
    colors: [{ name: 'Preto', hex: '#000' }, { name: 'Branco', hex: '#fff' }],
    sizes: ['P', 'M'],
    inStock: true,
    stockCount: 2,
  },
  { id: 'p2', name: 'Boné Vitta', price: 25, images: [], colors: [], sizes: [], inStock: false, stockCount: 0 },
] as unknown as Product[];

const setup = () => {
  const showToast = vi.fn();
  const onSaleComplete = vi.fn();
  render(<PosPanel products={products} showToast={showToast} onSaleComplete={onSaleComplete} />);
  return { showToast, onSaleComplete };
};

beforeEach(() => {
  createPosSale.mockReset();
  syncMercadoLivreStock.mockReset().mockResolvedValue(true);
  openReceipt.mockReset().mockReturnValue(true);
});

describe('PosPanel', () => {
  it('filters products by name ignoring accents and disables out-of-stock ones', () => {
    setup();
    expect(screen.getByRole('button', { name: 'Adicionar Boné Vitta' })).toBeDisabled();

    fireEvent.change(screen.getByPlaceholderText('Buscar produto pelo nome'), { target: { value: 'bone' } });

    expect(screen.queryByText('Camiseta Básica')).not.toBeInTheDocument();
    expect(screen.getByText('Boné Vitta')).toBeInTheDocument();
  });

  it('adds the chosen variant and caps quantity at the available stock', () => {
    const { showToast } = setup();
    fireEvent.change(screen.getByLabelText('Cor de Camiseta Básica'), { target: { value: 'Branco' } });
    fireEvent.change(screen.getByLabelText('Tamanho de Camiseta Básica'), { target: { value: 'M' } });
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar Camiseta Básica' }));

    expect(screen.getByText(/Branco \/ M/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Aumentar Camiseta Básica' }));
    expect(screen.getByLabelText('Quantidade de Camiseta Básica')).toHaveTextContent('2');

    fireEvent.click(screen.getByRole('button', { name: 'Aumentar Camiseta Básica' }));
    expect(screen.getByLabelText('Quantidade de Camiseta Básica')).toHaveTextContent('2');
    expect(showToast).toHaveBeenCalledWith(expect.stringContaining('Estoque máximo'), 'info');
  });

  it('blocks a discount larger than the subtotal', () => {
    setup();
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar Camiseta Básica' }));
    fireEvent.change(screen.getByPlaceholderText('0,00'), { target: { value: '50' } });

    expect(screen.getByText('O desconto é maior que o subtotal.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Finalizar venda/ })).toBeDisabled();
  });

  it('finishes the sale, syncs Mercado Livre and offers the receipt', async () => {
    createPosSale.mockResolvedValue('abcdef12-3456-7890-abcd-ef1234567890');
    const { showToast, onSaleComplete } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar Camiseta Básica' }));
    fireEvent.change(screen.getByPlaceholderText('0,00'), { target: { value: '5,50' } });
    fireEvent.click(screen.getByLabelText('Pix na maquininha'));

    fireEvent.click(screen.getByRole('button', { name: /Finalizar venda/ }));

    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Venda #abcdef12 registrada'));
    expect(createPosSale).toHaveBeenCalledWith(
      expect.objectContaining({ payment: 'pix_pos', discount: 5.5, customerName: '' }),
    );
    expect(showToast).toHaveBeenCalledWith('Venda registrada e estoque atualizado.', 'success');
    expect(onSaleComplete).toHaveBeenCalled();
    expect(syncMercadoLivreStock).toHaveBeenCalled();
    expect(screen.getByText(/Carrinho vazio/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Recibo/ }));
    expect(openReceipt).toHaveBeenCalledWith(expect.objectContaining({ totalAmount: 34.5, paymentMethod: 'pix_pos' }));
  });

  it('shows the server error and keeps the cart', async () => {
    createPosSale.mockRejectedValue(new Error('Estoque insuficiente.'));
    const { showToast } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar Camiseta Básica' }));

    fireEvent.click(screen.getByRole('button', { name: /Finalizar venda/ }));

    await waitFor(() => expect(showToast).toHaveBeenCalledWith('Estoque insuficiente.', 'error'));
    expect(screen.getByLabelText('Quantidade de Camiseta Básica')).toHaveTextContent('1');
    expect(syncMercadoLivreStock).not.toHaveBeenCalled();
  });
});
