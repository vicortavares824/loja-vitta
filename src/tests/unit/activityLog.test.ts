import { describe, it, expect } from 'vitest';
import { describeChanges } from '../../services/activityService';

describe('describeChanges', () => {
  it('shows old and new values for updates with friendly field names', () => {
    expect(
      describeChanges({
        action: 'update',
        changes: { price: { old: 38, new: 42 }, inStock: { old: true, new: false } },
      }),
    ).toEqual(['preço: 38 → 42', 'disponível: sim → não']);
  });

  it('shows only the value for inserts and deletes', () => {
    expect(describeChanges({ action: 'insert', changes: { name: { old: null, new: 'Camiseta' } } })).toEqual([
      'nome: Camiseta',
    ]);
    expect(describeChanges({ action: 'delete', changes: { active: { old: true, new: null } } })).toEqual([
      'ativo: sim',
    ]);
  });

  it('keeps unknown fields and shows empty values as a dash', () => {
    expect(describeChanges({ action: 'update', changes: { other: { old: null, new: 'x' } } })).toEqual([
      'other: — → x',
    ]);
  });
});
