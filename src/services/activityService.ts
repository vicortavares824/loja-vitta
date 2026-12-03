/** Log de atividades do admin (tabela activity_log, migração 20261204000000). Só admin lê. */
import { supabase } from '../config/supabase';

export interface ActivityEntry {
  id: number;
  tableName: string;
  recordId: string;
  action: 'insert' | 'update' | 'delete';
  actorId: string | null;
  changes: Record<string, { old: unknown; new: unknown }>;
  createdAt: string;
}

export const TABLE_LABEL: Record<string, string> = {
  products: 'Produto',
  orders: 'Pedido',
  coupons: 'Cupom',
  store_settings: 'Configurações',
};

const FIELD_LABEL: Record<string, string> = {
  name: 'nome',
  price: 'preço',
  stockCount: 'estoque',
  inStock: 'disponível',
  status: 'status',
  tracking_code: 'rastreio',
  cancel_reason: 'motivo do cancelamento',
  kind: 'tipo',
  percent_bps: 'percentual (bps)',
  fixed_cents: 'valor (centavos)',
  min_subtotal_cents: 'mínimo (centavos)',
  expires_at: 'validade',
  active: 'ativo',
  free_shipping_threshold_cents: 'frete grátis a partir de (centavos)',
};

function show(value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'boolean') return value ? 'sim' : 'não';
  return String(value);
}

/** "preço: 38 → 42" para cada campo alterado. */
export function describeChanges(entry: Pick<ActivityEntry, 'action' | 'changes'>): string[] {
  return Object.entries(entry.changes).map(([field, change]) => {
    const label = FIELD_LABEL[field] ?? field;
    if (entry.action === 'insert') return `${label}: ${show(change.new)}`;
    if (entry.action === 'delete') return `${label}: ${show(change.old)}`;
    return `${label}: ${show(change.old)} → ${show(change.new)}`;
  });
}

export const activityService = {
  async list(table?: string, limit = 100): Promise<ActivityEntry[]> {
    let query = supabase
      .from('activity_log')
      .select('id, table_name, record_id, action, actor_id, changes, created_at')
      .order('created_at', { ascending: false })
      .limit(limit);
    if (table) query = query.eq('table_name', table);
    const { data, error } = await query;
    if (error) throw error;
    return ((data ?? []) as Array<Record<string, unknown>>).map(r => ({
      id: Number(r.id),
      tableName: String(r.table_name),
      recordId: String(r.record_id),
      action: r.action as ActivityEntry['action'],
      actorId: (r.actor_id as string | null) ?? null,
      changes: (r.changes ?? {}) as ActivityEntry['changes'],
      createdAt: String(r.created_at),
    }));
  },
};
