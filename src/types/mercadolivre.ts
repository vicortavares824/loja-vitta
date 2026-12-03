/** Tipos da integração com o Mercado Livre compartilhados entre o admin e a API. */

export interface MlListingView {
  id: string;
  productId: string;
  productName: string | null;
  productStock: number;
  mlItemId: string;
  title: string | null;
  permalink: string | null;
  mlStatus: string | null;
  lastSyncedAt: string | null;
  lastSyncError: string | null;
}

export interface MlStatusView {
  /** false quando as variáveis ML_* não estão configuradas na Vercel. */
  configured: boolean;
  connected: boolean;
  nickname: string | null;
  listings: MlListingView[];
}

export type MlAdminRequest =
  | { action: 'status' }
  | { action: 'connect' }
  | { action: 'sync' }
  | { action: 'link'; productId: string; item: string }
  | { action: 'unlink'; listingId: string };
