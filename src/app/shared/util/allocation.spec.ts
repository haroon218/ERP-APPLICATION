import { OpenItem, allocateOldestFirst, daysOverdue, sortOldestFirst, validateManualAllocation } from './allocation';

const item = (id: string, due: string, open: string, date = due): OpenItem => ({
  id,
  doc_no: `INV-${id}`,
  doc_date: date,
  due_date: due,
  amount: open,
  open_amount: open,
});

describe('sortOldestFirst', () => {
  it('orders by due date, then document date, then number', () => {
    const sorted = sortOldestFirst([
      item('3', '2026-03-10', '100'),
      item('1', '2026-01-10', '100'),
      item('2b', '2026-02-10', '100', '2026-01-20'),
      item('2a', '2026-02-10', '100', '2026-01-15'),
    ]);
    expect(sorted.map((i) => i.id)).toEqual(['1', '2a', '2b', '3']);
  });

  it('does not change the input array', () => {
    const list = [item('2', '2026-02-01', '1'), item('1', '2026-01-01', '1')];
    sortOldestFirst(list);
    expect(list[0].id).toBe('2');
  });
});

describe('allocateOldestFirst', () => {
  const bills = [item('b', '2026-02-01', '8000'), item('a', '2026-01-01', '11000'), item('c', '2026-03-01', '5000')];

  it('clears the oldest bill first and part-pays the next', () => {
    const p = allocateOldestFirst(bills, '15000');
    expect(p.allocations).toEqual([
      { open_item_id: 'a', amount: '11000.0000' },
      { open_item_id: 'b', amount: '4000.0000' },
    ]);
    expect(p.unallocated).toBe('0.0000');
    expect(p.remaining).toBe('9000.0000');
  });

  it('part-pays the oldest bill when the payment is small', () => {
    const p = allocateOldestFirst(bills, '2500.50');
    expect(p.allocations).toEqual([{ open_item_id: 'a', amount: '2500.5000' }]);
    expect(p.remaining).toBe('21499.5000');
  });

  it('clears everything when the payment equals what is owed', () => {
    const p = allocateOldestFirst(bills, '24000');
    expect(p.allocations.length).toBe(3);
    expect(p.unallocated).toBe('0.0000');
    expect(p.remaining).toBe('0.0000');
  });

  it('keeps the extra as an advance when the payment is more than what is owed', () => {
    const p = allocateOldestFirst(bills, '30000');
    expect(p.unallocated).toBe('6000.0000');
    expect(p.remaining).toBe('0.0000');
  });

  it('allocates nothing for a zero or negative payment', () => {
    expect(allocateOldestFirst(bills, '0').allocations).toEqual([]);
    expect(allocateOldestFirst(bills, '-50').allocations).toEqual([]);
    expect(allocateOldestFirst(bills, '').remaining).toBe('24000.0000');
  });

  it('skips bills that are already settled', () => {
    const p = allocateOldestFirst([item('a', '2026-01-01', '0'), item('b', '2026-02-01', '100')], '60');
    expect(p.allocations).toEqual([{ open_item_id: 'b', amount: '60.0000' }]);
  });

  it('keeps the whole payment as an advance when nothing is open', () => {
    const p = allocateOldestFirst([], '500');
    expect(p.allocations).toEqual([]);
    expect(p.unallocated).toBe('500.0000');
  });

  it('does not lose paisa across many bills', () => {
    const many = Array.from({ length: 7 }, (_, i) => item(String(i), `2026-01-0${i + 1}`, '33.33'));
    const p = allocateOldestFirst(many, '100');
    expect(p.allocations.map((a) => a.amount)).toEqual(['33.3300', '33.3300', '33.3300', '0.0100']);
    expect(p.remaining).toBe('133.3100');
  });
});

describe('validateManualAllocation', () => {
  const bills = [item('a', '2026-01-01', '100'), item('b', '2026-02-01', '200')];

  it('accepts allocations within the open amounts and the payment', () => {
    expect(validateManualAllocation(bills, [{ open_item_id: 'b', amount: '200' }, { open_item_id: 'a', amount: '50' }], '250')).toBeNull();
  });

  it('rejects an allocation above the open amount', () => {
    expect(validateManualAllocation(bills, [{ open_item_id: 'a', amount: '100.01' }], '500')).toContain('INV-a');
  });

  it('rejects allocations above the payment', () => {
    expect(validateManualAllocation(bills, [{ open_item_id: 'a', amount: '100' }, { open_item_id: 'b', amount: '100' }], '150')).toContain('more than the payment');
  });

  it('rejects an unknown bill and a negative amount', () => {
    expect(validateManualAllocation(bills, [{ open_item_id: 'zz', amount: '1' }], '10')).toContain('no longer open');
    expect(validateManualAllocation(bills, [{ open_item_id: 'a', amount: '-1' }], '10')).toContain('negative');
  });
});

describe('daysOverdue', () => {
  it('counts days past the due date', () => {
    expect(daysOverdue('2026-01-01', '2026-01-31')).toBe(30);
    expect(daysOverdue('2026-02-28', '2026-03-01')).toBe(1);
  });

  it('is zero or negative when not yet due', () => {
    expect(daysOverdue('2026-05-10', '2026-05-10')).toBe(0);
    expect(daysOverdue('2026-05-10', '2026-05-01')).toBe(-9);
  });
});
