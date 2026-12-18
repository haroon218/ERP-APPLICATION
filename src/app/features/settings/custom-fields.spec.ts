import { fieldKey, fieldProblem } from './custom-fields.page';

describe('extra field set-up', () => {
  it('makes a storage key from the name', () => {
    expect(fieldKey(' Fabric GSM ')).toBe('fabric_gsm');
    expect(fieldKey("Owner's CNIC no.")).toBe('owner_s_cnic_no');
  });

  it('wants a usable name and choices for a list', () => {
    expect(fieldProblem('رنگ', 'text', '')).not.toBeNull();
    expect(fieldProblem('Shade', 'dropdown', ' , ')).not.toBeNull();
    expect(fieldProblem('Shade', 'dropdown', 'Navy, Black')).toBeNull();
  });
});
