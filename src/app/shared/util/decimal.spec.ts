import {
  add,
  dec,
  div,
  formatDecimal,
  formatMoney,
  formatQty,
  isValidDecimal,
  max,
  min,
  mul,
  percent,
  sub,
  sum,
  toFixed,
  toMoneyString,
  toQtyString,
  uomBreakdown,
} from './decimal';

describe('decimal helpers', () => {
  it('parses API strings, numbers and grouped text', () => {
    expect(dec('21000.0000').toString()).toBe('21000');
    expect(dec('1,250.50').toString()).toBe('1250.5');
    expect(dec(7).toString()).toBe('7');
  });

  it('treats empty and invalid input as zero', () => {
    for (const v of ['', ' ', '-', '.', 'abc', null, undefined]) expect(dec(v).eq(0)).toBeTrue();
  });

  it('adds without float error', () => {
    expect(add('0.1', '0.2').toString()).toBe('0.3');
    expect(sum(['0.1', '0.2', '0.3']).toString()).toBe('0.6');
    expect(sub('1', '0.9').toString()).toBe('0.1');
  });

  it('multiplies and divides exactly', () => {
    expect(mul('6', '3500').toString()).toBe('21000');
    expect(mul('1.1', '1.1').toString()).toBe('1.21');
    expect(div('10', '4').toString()).toBe('2.5');
  });

  it('returns zero when dividing by zero', () => {
    expect(div('10', '0').toString()).toBe('0');
  });

  it('picks min and max', () => {
    expect(min('2', '10').toString()).toBe('2');
    expect(max('2', '10').toString()).toBe('10');
  });

  it('rounds half up', () => {
    expect(toFixed('2.345', 2)).toBe('2.35');
    expect(toFixed('2.344', 2)).toBe('2.34');
    expect(toFixed('1.005', 2)).toBe('1.01');
    expect(toFixed('-2.345', 2)).toBe('-2.35');
  });

  it('produces API strings with 4 and 6 decimals', () => {
    expect(toMoneyString('21000')).toBe('21000.0000');
    expect(toQtyString('7.5')).toBe('7.500000');
  });

  it('formats money with thousands separators', () => {
    expect(formatMoney('21000')).toBe('21,000.00');
    expect(formatMoney('1234567.891')).toBe('1,234,567.89');
    expect(formatMoney('999.995')).toBe('1,000.00');
    expect(formatMoney('0')).toBe('0.00');
  });

  it('formats negative money and never shows -0.00', () => {
    expect(formatMoney('-1500')).toBe('-1,500.00');
    expect(formatMoney('-0.001')).toBe('0.00');
  });

  it('adds a currency symbol and honours the decimal count', () => {
    expect(formatMoney('21000', 2, 'PKR')).toBe('PKR 21,000.00');
    expect(formatMoney('21000.5', 0)).toBe('21,001');
  });

  it('formats quantity trimming trailing zeros', () => {
    expect(formatQty('240.500000')).toBe('240.5');
    expect(formatQty('7.000000', 3, 'kg')).toBe('7 kg');
    expect(formatQty('1.9234', 3)).toBe('1.923');
    expect(formatQty('1200', 0, 'pcs')).toBe('1,200 pcs');
  });

  it('formats a fixed number of decimals', () => {
    expect(formatDecimal('1234.5', 3)).toBe('1,234.500');
  });

  it('validates typed decimals against a precision', () => {
    expect(isValidDecimal('12.34', 2)).toBeTrue();
    expect(isValidDecimal('12.345', 2)).toBeFalse();
    expect(isValidDecimal('12.', 2)).toBeTrue();
    expect(isValidDecimal('1,250', 2)).toBeTrue();
    expect(isValidDecimal('12.5', 0)).toBeFalse();
    expect(isValidDecimal('abc', 2)).toBeFalse();
    expect(isValidDecimal('', 2)).toBeTrue();
  });

  it('rejects negatives unless allowed', () => {
    expect(isValidDecimal('-5', 2)).toBeFalse();
    expect(isValidDecimal('-5', 2, true)).toBeTrue();
  });

  it('computes a percentage and guards a zero whole', () => {
    expect(percent('250', '1000')).toBe('25.00');
    expect(percent('1', '3')).toBe('33.33');
    expect(percent('5', '0')).toBe('0.00');
  });

  it('breaks a base quantity into big units plus the rest', () => {
    expect(uomBreakdown('240.5', '25', 'Bag', 'kg')).toBe('9 Bag + 15.5 kg');
    expect(uomBreakdown('50', '25', 'Bag', 'kg')).toBe('2 Bag');
    expect(uomBreakdown('10', '25', 'Bag', 'kg')).toBe('10 kg');
  });
});
