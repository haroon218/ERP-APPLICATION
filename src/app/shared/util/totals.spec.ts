import { computeLine, computeSaleTotals, creditCheck } from './totals';

describe('computeLine', () => {
  it('multiplies quantity by price', () => {
    expect(computeLine({ qty: '6', unitPrice: '3500', qtyPrecision: 0 })).toEqual({ qty: '6', lineTotal: '21000.00', rounding: '0.00' });
  });

  it('subtracts a line discount', () => {
    expect(computeLine({ qty: '2', unitPrice: '100', discount: '15' }).lineTotal).toBe('185.00');
  });

  it('works out the quantity from an amount that divides evenly (Rs 520 at 260/kg)', () => {
    expect(computeLine({ qty: 0, unitPrice: '260', amount: '520', qtyPrecision: 3 })).toEqual({ qty: '2.000', lineTotal: '520.00', rounding: '0.00' });
  });

  it('records a rounding amount when the quantity must be rounded (Rs 500 at 260/kg)', () => {
    expect(computeLine({ qty: 0, unitPrice: '260', amount: '500', qtyPrecision: 3 })).toEqual({ qty: '1.923', lineTotal: '499.98', rounding: '0.02' });
  });

  it('rounds the quantity to the unit precision', () => {
    expect(computeLine({ qty: 0, unitPrice: '3', amount: '10', qtyPrecision: 0 })).toEqual({ qty: '3', lineTotal: '9.00', rounding: '1.00' });
  });

  it('falls back to quantity when the price is zero', () => {
    expect(computeLine({ qty: '4', unitPrice: '0', amount: '100' }).lineTotal).toBe('0.00');
  });

  it('does not suffer float error', () => {
    expect(computeLine({ qty: '0.1', unitPrice: '0.2', qtyPrecision: 1 }).lineTotal).toBe('0.02');
    expect(computeLine({ qty: '1.15', unitPrice: '100', qtyPrecision: 2 }).lineTotal).toBe('115.00');
  });
});

describe('computeSaleTotals (Quick Sale)', () => {
  const fans = [{ qty: '6', unitPrice: '3500', qtyPrecision: 0 }];

  it('is fully paid when the payment equals the total', () => {
    const t = computeSaleTotals(fans, ['21000']);
    expect(t.total).toBe('21000.00');
    expect(t.paid).toBe('21000.00');
    expect(t.onCredit).toBe('0.00');
    expect(t.status).toBe('paid');
  });

  it('puts the unpaid part on credit (21,000 sold, 10,000 paid)', () => {
    const t = computeSaleTotals(fans, ['10000']);
    expect(t.paid).toBe('10000.00');
    expect(t.onCredit).toBe('11000.00');
    expect(t.change).toBe('0.00');
    expect(t.status).toBe('partly_paid');
  });

  it('is a full credit sale when nothing is paid', () => {
    const t = computeSaleTotals(fans, ['']);
    expect(t.paid).toBe('0.00');
    expect(t.onCredit).toBe('21000.00');
    expect(t.status).toBe('credit');
  });

  it('adds several payments (cash + bank)', () => {
    const t = computeSaleTotals(fans, ['5000', '6000.50']);
    expect(t.paid).toBe('11000.50');
    expect(t.onCredit).toBe('9999.50');
  });

  it('gives change and never records more than the total', () => {
    const t = computeSaleTotals(fans, ['25000']);
    expect(t.paid).toBe('21000.00');
    expect(t.change).toBe('4000.00');
    expect(t.onCredit).toBe('0.00');
    expect(t.status).toBe('paid');
  });

  it('sums several lines', () => {
    const t = computeSaleTotals(
      [
        { qty: '2', unitPrice: '149.99', qtyPrecision: 0 },
        { qty: '1.5', unitPrice: '260', qtyPrecision: 3 },
      ],
      [],
    );
    expect(t.subtotal).toBe('689.98');
    expect(t.total).toBe('689.98');
  });

  it('keeps the total equal to the amount the customer asked for on a sell-by-amount line', () => {
    const t = computeSaleTotals([{ qty: 0, unitPrice: '260', amount: '500', qtyPrecision: 3 }], ['500']);
    expect(t.subtotal).toBe('499.98');
    expect(t.rounding).toBe('0.02');
    expect(t.total).toBe('500.00');
    expect(t.status).toBe('paid');
  });

  it('returns zeros for an empty sale', () => {
    const t = computeSaleTotals([], []);
    expect(t.total).toBe('0.00');
    expect(t.status).toBe('paid');
  });
});

describe('creditCheck', () => {
  it('passes while the new balance is within the limit', () => {
    expect(creditCheck('5000', '11000', '20000')).toEqual({ newBalance: '16000.00', over: false, overBy: '0.00' });
  });

  it('flags a sale that takes the customer over the limit', () => {
    expect(creditCheck('15000', '11000', '20000')).toEqual({ newBalance: '26000.00', over: true, overBy: '6000.00' });
  });

  it('allows exactly the limit', () => {
    expect(creditCheck('9000', '11000', '20000').over).toBeFalse();
  });

  it('treats a zero limit as no limit', () => {
    expect(creditCheck('900000', '11000', '0').over).toBeFalse();
  });

  it('does not flag a cash sale to a customer already over the limit', () => {
    expect(creditCheck('30000', '0', '20000').over).toBeFalse();
  });
});
