import { ChoiceGroup, blankGroup, draftProblem, groupBody, ruleText, toDraft } from './menu-choices.api';

const NONE = '00000000-0000-0000-0000-000000000000';
const G: ChoiceGroup = {
  id: 'g1', name: 'Toppings', min_choices: 0, max_choices: 2, is_active: true,
  options: [
    { id: 'o1', name: 'Extra cheese', sort: 0, price: '150.0000', item_id: 'cheese', item_name: 'Cheese', qty: '1.000000', is_active: true },
    { id: 'o2', name: 'No onion', sort: 1, price: '0.0000', item_id: NONE, item_name: '', qty: '1.000000', is_active: true },
    { id: 'o3', name: 'Old', sort: 2, price: '0.0000', item_id: NONE, item_name: '', qty: '1.000000', is_active: false },
  ],
  item_ids: ['pizza'], item_names: ['Pizza'],
};

describe('menu choices screen', () => {
  it('turns a saved group into a form and back into a body', () => {
    const d = toDraft(G);
    expect(d.options.length).toBe(2);
    expect(d.options[0].item?.name).toBe('Cheese');
    expect(d.options[1].item).toBeNull();
    expect(d.items).toEqual([{ id: 'pizza', name: 'Pizza' }]);
    expect(groupBody(d)).toEqual({
      name: 'Toppings', min_choices: 0, max_choices: 2, is_active: true,
      options: [
        { id: 'o1', name: 'Extra cheese', price: '150.0000', item_id: 'cheese', qty: '1.000000', is_active: true },
        { id: 'o2', name: 'No onion', price: '0.0000', qty: '1', is_active: true },
      ],
    });
  });

  it('explains what is wrong before saving', () => {
    const d = { ...blankGroup(), name: 'Size' };
    expect(draftProblem({ ...d, name: ' ' })).toContain('name');
    expect(draftProblem(d)).toContain('at least one choice');
    const ok = { ...d, options: [{ ...d.options[0], name: 'Regular' }, { ...d.options[0], name: 'Large', price: '300' }], min: '1', max: '1' };
    expect(draftProblem(ok)).toBeNull();
    expect(draftProblem({ ...ok, min: '2', max: '1' })).toContain('cannot be more');
    expect(draftProblem({ ...ok, min: '3', max: '0' })).toContain('more than the choices');
    expect(draftProblem({ ...ok, options: [ok.options[0], { ...ok.options[1], name: 'regular' }] })).toContain('same name');
  });

  it('says the rule in words', () => {
    expect(ruleText(1, 1)).toBe('Pick 1');
    expect(ruleText(0, 2)).toBe('Pick 0 to 2');
    expect(ruleText(0, 0)).toBe('Pick any');
    expect(ruleText(1, 0)).toBe('Pick at least 1');
  });
});
