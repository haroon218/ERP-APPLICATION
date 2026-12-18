import { CustomFieldDef, customBody, customMissing } from './custom-fields';

const def = (key: string, data_type: string, required = false): CustomFieldDef => ({ id: key, entity: 'item', key, label: key.toUpperCase(), data_type, options: null, required, show_in_list: false, sort_order: 0 });

describe('custom field values', () => {
  const defs = [def('shade', 'text', true), def('gsm', 'number'), def('made', 'date')];

  it('sends numbers as numbers and leaves empty and unknown fields out', () => {
    expect(customBody(defs, { shade: ' Navy ', gsm: '180', made: '', old: 'x' })).toEqual({ shade: 'Navy', gsm: 180 });
  });

  it('names the required field left empty', () => {
    expect(customMissing(defs, { gsm: '1' })).toBe('SHADE');
    expect(customMissing(defs, { shade: 'Navy' })).toBe('');
  });
});
