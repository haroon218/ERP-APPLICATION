import { Project, billedPct, budgetRows, budgetUsed, entryProblem, isBill, projectProblem, projectSums, retentionOf } from './projects.api';

describe('projects (X11)', () => {
  it('works out what is held back', () => {
    expect(retentionOf('240000', '10')).toBe('24000.00');
    expect(retentionOf('', '10')).toBe('0.00');
    expect(retentionOf('500', '')).toBe('0.00');
  });

  it('sets each cost against its budget', () => {
    const rows = budgetRows({
      budget: { material: '300000', labor: '100000', subcontract: '0', other: '20000' },
      totals: { material: '120000', labor: '130000', subcontract: '50000', other: '4000' } as never,
    });
    expect(rows.map((r) => r.used)).toEqual(['40', '130', '', '20']);
    expect(rows.map((r) => r.left)).toEqual(['180000', '-30000', '-50000', '16000']);
  });

  it('checks a project before it is saved', () => {
    const line = { description: 'Foundation', qty: '100', rate: '4000' };
    expect(projectProblem('VILLA', 'Khan villa', '10', [line])).toBeNull();
    expect(projectProblem('', 'Khan villa', '10', [])).toBe('Give the project a code and a name.');
    expect(projectProblem('VILLA', 'Khan villa', '120', [])).toBe('Retention is a percentage from 0 to 100.');
    expect(projectProblem('VILLA', 'Khan villa', '', [{ ...line, qty: '' }])).toContain('bill of quantities');
  });

  it('checks an entry before it is posted', () => {
    const date = '2027-01-02T00:00:00Z';
    expect(entryProblem({ kind: 'material', date, lines: [{ item_id: 'c', qty: '120' }] })).toBeNull();
    expect(entryProblem({ kind: 'material', date, lines: [] })).toBe('Add the material issued.');
    expect(entryProblem({ kind: 'labor', date, lines: [{ worker: 'Mason', qty: '40', rate: '500' }] })).toBeNull();
    expect(entryProblem({ kind: 'labor', date, lines: [{ worker: ' ', qty: '40', rate: '500' }] })).toContain('who worked');
    expect(entryProblem({ kind: 'bill', date, lines: [] })).toContain('quantity done');
    expect(entryProblem({ kind: 'subcontract', date, amount: '50000' })).toBe('Choose the subcontractor.');
    expect(entryProblem({ kind: 'subcontract', date, party_id: 'v', amount: '0' })).toBe('Give the amount.');
    expect(entryProblem({ kind: 'expense', date, amount: '4000' })).toBe('Say what the money was spent on.');
    expect(entryProblem({ kind: 'retention_bill', date, amount: '10000' })).toBeNull();
    expect(entryProblem({ kind: 'time_bill', date })).toBeNull();
    expect(entryProblem({ kind: 'labor', date, lines: [{ worker: 'Developer', qty: '30', rate: '2000', bill_rate: '5000' }] })).toBeNull();
  });
});

describe('project figures', () => {
  const project = (over: { contract?: string; budget?: string; billed?: string; cost?: string; profit?: string }): Project =>
    ({
      contract_value: over.contract ?? '0',
      budget: { material: over.budget ?? '0', labor: '0', subcontract: '0', other: '0' },
      totals: { billed: over.billed ?? '0', cost: over.cost ?? '0', profit: over.profit ?? '0', unbilled: '0', retention_receivable: '0' },
    }) as Project;

  it('gives no percentage without a budget or a contract', () => {
    expect(budgetUsed(project({ cost: '50' }))).toBeNull();
    expect(billedPct(project({ billed: '50' }))).toBeNull();
    expect(budgetUsed(project({ budget: '200', cost: '250' }))).toBe(125);
    expect(billedPct(project({ contract: '400', billed: '100' }))).toBe(25);
  });
  it('adds up a list and counts what is over budget', () => {
    const s = projectSums([project({ budget: '100', cost: '120', profit: '-20' }), project({ budget: '100', cost: '100', profit: '50' }), project({ cost: '5' })]);
    expect([s.cost, s.profit, s.over]).toEqual(['225', '30', 1]);
  });
  it('knows which entries go to the customer', () => {
    expect(isBill('time_bill')).toBeTrue();
    expect(isBill('subcontract')).toBeFalse();
  });
});
