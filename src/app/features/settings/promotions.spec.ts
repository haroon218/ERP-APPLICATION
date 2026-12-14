import { ItemRef } from '../../shared/data/lookup.api';
import { PromotionRow, blankPromo, promoBody, promoOffer, promoProblem, promoToDraft } from './promotions.api';

const juice = { id: 'j', code: 'JU1', name: 'Juice' } as ItemRef;

describe('promotions screen (X1)', () => {
  it('explains what is missing, kind by kind', () => {
    const d = { ...blankPromo(), name: 'Snacks' };
    expect(promoProblem({ ...d, name: '' })).toBe('name');
    expect(promoProblem(d)).toBe('percent');
    expect(promoProblem({ ...d, value: '10' })).toBeNull();
    expect(promoProblem({ ...d, kind: 'mix_match', size: '1', value: '200' })).toBe('size');
    expect(promoProblem({ ...d, kind: 'mix_match', size: '3', value: '' })).toBe('setPrice');
    expect(promoProblem({ ...d, value: '10', from_time: '17:00' })).toBe('times');
    expect(promoProblem({ ...d, value: '10', days: 0 })).toBe('days');
  });

  it('builds the rule the server takes and reads it back', () => {
    const d = { ...blankPromo(), name: ' Snacks 3 for 200 ', kind: 'mix_match' as const, size: '3', value: '200', items: [juice], category_ids: ['c1'], days: 1 + 16, from_time: '17:00', to_time: '19:00' };
    const body = promoBody(d);
    expect(body.name).toBe('Snacks 3 for 200');
    expect(body.rule).toEqual(jasmine.objectContaining({ mix_qty: '3', mix_price: '200', percent: '0', item_ids: ['j'], category_ids: ['c1'], days: 17, from_time: '17:00', to_time: '19:00' }));
    const row: PromotionRow = { id: 'p', ...body, is_active: true, valid_from: '2026-12-01T00:00:00Z' };
    const back = promoToDraft(row, [juice]);
    expect(back).toEqual(jasmine.objectContaining({ kind: 'mix_match', size: '3', value: '200', days: 17, valid_from: '2026-12-01', items: [juice] }));
    expect(promoOffer(row)).toEqual({ key: 'offerMix', params: { n: '3', price: '200.00' } });
    expect(promoBody({ ...blankPromo(), name: 'All', value: '5' }).rule.days).toBeUndefined();
  });
});
