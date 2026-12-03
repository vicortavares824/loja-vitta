import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { activityService, describeChanges, TABLE_LABEL, type ActivityEntry } from '../../services/activityService';

const ACTION_LABEL: Record<ActivityEntry['action'], string> = {
  insert: 'criou',
  update: 'alterou',
  delete: 'excluiu',
};
const INPUT = 'min-h-[40px] bg-ink border border-line-strong rounded-[2px] px-3 text-sm text-paper';

const who = (actorId: string | null): string => (actorId === null ? 'Sistema' : `Usuário ${actorId.slice(0, 8)}`);

/** Aba do admin: histórico de quem mudou preço, estoque, pedidos, cupons e configurações. */
export function ActivityLogPanel() {
  const [table, setTable] = useState('');
  const [entries, setEntries] = useState<ActivityEntry[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    setEntries(null);
    setFailed(false);
    activityService
      .list(table || undefined)
      .then(list => {
        if (active) setEntries(list);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [table]);

  return (
    <div className="space-y-6">
      <label className="flex items-center gap-3 text-sm text-mute">
        Mostrar
        <select value={table} onChange={e => setTable(e.target.value)} className={INPUT}>
          <option value="">Tudo</option>
          {Object.entries(TABLE_LABEL).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>

      {failed ? (
        <p className="text-sm text-mute">
          Não foi possível carregar. Rode a migração 20261204000000_activity_log.sql no Supabase.
        </p>
      ) : entries === null ? (
        <p className="flex items-center gap-2 text-sm text-mute">
          <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" /> Carregando...
        </p>
      ) : entries.length === 0 ? (
        <p className="text-sm text-mute">Nenhuma atividade registrada ainda.</p>
      ) : (
        <ul className="divide-y divide-line border border-line">
          {entries.map(e => (
            <li key={e.id} className="space-y-1 p-4 text-sm">
              <p className="text-paper">
                <span className="font-display uppercase tracking-[0.04em]">{who(e.actorId)}</span>{' '}
                {ACTION_LABEL[e.action]} {TABLE_LABEL[e.tableName] ?? e.tableName}{' '}
                <span className="font-mono text-mute">#{e.recordId.slice(0, 8)}</span>
              </p>
              <ul className="text-paper-2">
                {describeChanges(e).map(line => (
                  <li key={line} className="break-words">
                    {line}
                  </li>
                ))}
              </ul>
              <p className="text-xs text-mute">{new Date(e.createdAt).toLocaleString('pt-BR')}</p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
