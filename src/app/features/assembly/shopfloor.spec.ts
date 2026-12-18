import { recipeBody, blankPart } from '../items/recipe.api';
import { routingOps, routingProblem, stepMinutes, suggestionText, workCenterProblem } from './shopfloor.api';
import { subcontractProblem } from './subcontract.page';

describe('manufacturing shop floor (X8)', () => {
  it('checks a work center', () => {
    const w = { code: 'SAW', name: 'Saw', capacity_per_day: '480', labor_rate: '600', machine_rate: '0', overhead_rate: '300' };
    expect(workCenterProblem(w)).toBeNull();
    expect(workCenterProblem({ ...w, name: ' ' })).toBe('Give the work center a code and a name.');
    expect(workCenterProblem({ ...w, labor_rate: '-1' })).toBe('Capacity and rates cannot be negative.');
  });

  it('numbers routing steps and checks them', () => {
    const steps = [
      { work_center_id: 'saw', description: ' Cut ', setup: '30', run: '10' },
      { work_center_id: null, description: '', setup: '', run: '' },
      { work_center_id: 'assy', description: '', setup: '', run: '20' },
    ];
    expect(routingOps(steps)).toEqual([
      { seq: 10, work_center_id: 'saw', description: 'Cut', setup_minutes: '30', run_minutes_per_unit: '10' },
      { seq: 20, work_center_id: 'assy', description: undefined, setup_minutes: '0', run_minutes_per_unit: '20' },
    ]);
    expect(routingProblem(true, 'R-TABLE', steps)).toBeNull();
    expect(routingProblem(false, 'R-TABLE', steps)).toBe('Choose the product.');
    expect(routingProblem(true, ' ', steps)).toBe('Give the routing a code.');
    expect(routingProblem(true, 'R', [{ work_center_id: null, setup: '', run: '' }])).toBe('Add at least one step with its work center.');
    expect(routingProblem(true, 'R', [{ work_center_id: 'saw', setup: '', run: '0' }])).toBe('Each step needs setup or run minutes.');
    expect(stepMinutes({ setup_minutes: '30', run_minutes_per_unit: '10' }, '5')).toBe('80');
  });

  it('labels suggestions', () => {
    expect(suggestionText({ kind: 'produce', late: false })).toBe('Make');
    expect(suggestionText({ kind: 'purchase', late: true })).toBe('Buy · late');
  });

  it('checks a subcontract order', () => {
    const mats = [{ item: { id: 'top' }, qty: '2' }];
    expect(subcontractProblem(true, true, '2', mats)).toBeNull();
    expect(subcontractProblem(false, true, '2', mats)).toBe('Choose the vendor who does the work.');
    expect(subcontractProblem(true, true, '0', mats)).toBe('Give how many come back.');
    expect(subcontractProblem(true, true, '2', [{ item: null, qty: '' }])).toBe('Add the material you send.');
    expect(subcontractProblem(true, true, '2', [{ item: { id: 'top' }, qty: '' }])).toBe('Every material needs a quantity.');
  });

  it('puts the routing and QC on a kit recipe only', () => {
    const rows = [{ ...blankPart(), item: { id: 'p', base_uom_code: 'pcs' } as never, qty: '4' }];
    const kit = recipeBody('t', 'kit', rows, '', { routingId: 'r1', qc: true });
    expect(kit.routing_id).toBe('r1');
    expect(kit.qc_required).toBeTrue();
    const combo = recipeBody('t', 'combo', rows, '', { routingId: 'r1', qc: true });
    expect(combo.routing_id).toBeUndefined();
    expect(combo.qc_required).toBeUndefined();
  });
});
