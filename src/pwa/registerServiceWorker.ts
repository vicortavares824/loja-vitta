/**
 * Registra o service worker (public/sw.js) só no build de produção: no `vite dev`
 * ele atrapalharia o recarregamento automático.
 */
export function registerServiceWorker(): void {
  if (!import.meta.env.PROD || typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      // Sem service worker a loja funciona normalmente; nada a fazer.
    });
  });
}
