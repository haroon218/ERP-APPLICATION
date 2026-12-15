import { blankPromo, promoBody, promoToDraft } from '../settings/promotions.api';
import { groupProblem } from '../settings/customer-groups.page';
import { partyToInput, patchBody } from '../parties/parties.api';
import { schemesByRow } from './quick-sale.page';
import { daysLabel, moved, routeProblem } from './routes.page';

// X2 wholesale (ADR-0049): routes, customer groups, trade schemes on Quick Sale.
describe('wholesale', () => {
  it('names the visit days', () => {
    expect(daysLabel(127)).toBe('Every day');
    expect(daysLabel(1 + 4 + 16)).toBe('Mon, Wed, Fri');
    expect(daysLabel(0)).toBe('No days');
  });

  it('checks the route and group forms', () => {
    expect(routeProblem('', 'North')).toBe('Give the route a code.');
    expect(routeProblem('R1', ' ')).toBe('Give the route a name.');
    expect(routeProblem('R1', 'North')).toBeNull();
    expect(groupProblem('RET', '')).toBe('Give the group a name.');
    expect(groupProblem('RET', 'Retailers')).toBeNull();
  });

  it('moves customers in the visit order', () => {
    expect(moved(['a', 'b', 'c'], 2, -1)).toEqual(['a', 'c', 'b']);
    expect(moved(['a', 'b'], 0, -1)).toEqual(['a', 'b']);
  });

  it('puts each scheme on its grid row, skipping lines with nothing', () => {
    const q = {
      discount_total: '120',
      lines: [
        { name: 'Soap 10 + 1', discount: '0', free_qty: '2' },
        { discount: '0', free_qty: '0' },
        { name: 'Rice 2%', discount: '120', free_qty: '0' },
      ],
    };
    const by = schemesByRow([0, 2, 3], q);
    expect(Object.keys(by)).toEqual(['0', '3']);
    expect(by[3].discount).toBe('120');
    expect(schemesByRow([0], null)).toEqual({});
  });

  it('keeps the customer group and price list when a customer is saved', () => {
    const v = partyToInput({
      id: 'p', code: 'C1', name: 'Shop A', kind: 'org', is_customer: true, is_vendor: false, phone: null, email: null, tax_id: null, version: 1,
      customer: { credit_limit: '20000', credit_days: 30, credit_policy: 'hold', customer_group_id: 'g1', price_list_id: 'pl1' },
    });
    expect(v.credit_policy).toBe('hold');
    const body = patchBody(1, v) as { customer: { customer_group_id: string; price_list_id: string } };
    expect(body.customer.customer_group_id).toBe('g1');
    expect(body.customer.price_list_id).toBe('pl1');
  });

  it('limits a promotion to customer groups and reads it back', () => {
    const body = promoBody({ ...blankPromo(), name: 'Rice 2%', value: '2', group_ids: ['g1'] });
    expect(body.rule.customer_group_ids).toEqual(['g1']);
    expect(promoBody({ ...blankPromo(), name: 'All', value: '5' }).rule.customer_group_ids).toBeUndefined();
    const back = promoToDraft({ id: 'x', is_active: true, ...body }, []);
    expect(back.group_ids).toEqual(['g1']);
  });
});
