import { termProblem } from './payment-terms.page';

describe('payment term check', () => {
  it('wants a code and whole days', () => {
    expect(termProblem('', '30')).toContain('code');
    expect(termProblem('NET30', '1.5')).toContain('whole');
    expect(termProblem('NET30', '30')).toBeNull();
    expect(termProblem('CASH', '')).toBeNull();
  });
});
