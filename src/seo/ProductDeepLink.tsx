import { useEffect } from 'react';
import { useCart } from '../context/CartContext';
import { tomatoApi } from '../services/tomatoApi';
import { PRODUCT_PARAM } from './useProductSeo';

/** Ao abrir um link /products?p=<id> (Google, compartilhamento), já abre a peça. */
export function ProductDeepLink() {
  const { setQuickViewProduct } = useCart();

  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get(PRODUCT_PARAM);
    if (!id) return;
    let active = true;
    tomatoApi
      .getProductById(id)
      .then(product => {
        if (active && product) setQuickViewProduct(product);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [setQuickViewProduct]);

  return null;
}
