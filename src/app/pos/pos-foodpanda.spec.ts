import { foodpandaStep } from '../features/settings/foodpanda.page';
import { foodpandaCount, groupFoodpanda } from './pos-foodpanda';
import { FoodpandaOrder, FoodpandaSettings } from './pos.api';

const order = (o: Partial<FoodpandaOrder>) => ({ id: o.status, lines: [], expires_at: null, ready_at: null, told: 'sent', unseen: false, ...o }) as unknown as FoodpandaOrder;

describe('Foodpanda orders at the till', () => {
  it('puts the order that runs out first on top', () => {
    const g = groupFoodpanda([
      order({ id: 'none', status: 'waiting' }),
      order({ id: 'late', status: 'waiting', expires_at: '2026-12-26T10:20:00Z' }),
      order({ id: 'soon', status: 'waiting', expires_at: '2026-12-26T10:05:00Z' }),
      order({ id: 'gone', status: 'cancelled', unseen: true }),
      order({ id: 'read', status: 'cancelled' }),
      order({ id: 'done', status: 'picked_up' }),
    ]);
    expect(g.waiting.map((o) => o.id)).toEqual(['soon', 'late', 'none']);
    expect(g.cancelled.map((o) => o.id)).toEqual(['gone']);
    expect(g.accepted).toEqual([]);
  });

  it('counts only what needs somebody', () => {
    const cooking = order({ status: 'accepted' });
    expect(foodpandaCount([cooking])).toBe(0);
    expect(foodpandaCount([order({ status: 'waiting' }), { ...cooking, ready_at: 'x' }, { ...cooking, told: 'failed' }, cooking])).toBe(3);
  });

  it('says what is still to be set up', () => {
    const s = { username: 'u', has_password: true, has_secret: false, outlets: [], is_active: false } as unknown as FoodpandaSettings;
    expect(foodpandaStep(s)).toBe('credentials');
    expect(foodpandaStep({ ...s, has_secret: true })).toBe('outlet');
    const ready = { ...s, has_secret: true, outlets: [{ is_active: true }] } as unknown as FoodpandaSettings;
    expect(foodpandaStep(ready)).toBe('switchOn');
    expect(foodpandaStep({ ...ready, is_active: true })).toBe('done');
  });
});
