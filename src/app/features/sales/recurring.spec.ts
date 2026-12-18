import { recurringProblem, runSummary } from './recurring.page';

describe('recurring invoices (X12)', () => {
  it('checks a recurring invoice before it is saved', () => {
    const line = { item_id: 'i', qty: '1' };
    expect(recurringProblem('Acme support', 'c', [line])).toBeNull();
    expect(recurringProblem(' ', 'c', [line])).toContain('name');
    expect(recurringProblem('Acme support', undefined, [line])).toBe('Choose the customer to invoice.');
    expect(recurringProblem('Acme support', 'c', [])).toBe('Add at least one item.');
    expect(recurringProblem('Acme support', 'c', [{ item_id: 'i', qty: '0' }])).toContain('quantity');
  });

  it('says what a run did', () => {
    expect(runSummary([])).toBe('Nothing is due today.');
    expect(runSummary([{ name: 'a', total: '20000', doc_no: 'INV-1' }])).toBe('1 invoice made');
    expect(runSummary([{ name: 'a', total: '1' }, { name: 'b', total: '2' }, { name: 'c', total: '0', error: 'no price' }])).toBe('2 invoices made, 1 could not be made');
  });
});
