import { LookupResult } from './pos.api';
import { lineFromLookup, rxNeed, rxProblem } from './pos-cart';
import { pharmaProblem } from '../features/items/items.api';

const drug = (schedule?: LookupResult['schedule']): LookupResult =>
  ({ item_id: 'd', code: 'D', name: 'Drug', item_type: 'stockable', status: 'active', barcode: '', uom_id: 'u', uom: 'tab', factor: '1', price: '2', schedule }) as LookupResult;

describe('pharmacy at the till (ADR-0048)', () => {
  it('asks for the strictest prescription the cart needs', () => {
    expect(rxNeed([lineFromLookup(drug())])).toBe('none');
    expect(rxNeed([lineFromLookup(drug('otc')), lineFromLookup(drug('prescription'))])).toBe('prescription');
    expect(rxNeed([lineFromLookup(drug('prescription')), lineFromLookup(drug('controlled'))])).toBe('controlled');
  });

  it('names the first thing missing from the prescription', () => {
    expect(rxProblem(null, 'none')).toBeNull();
    expect(rxProblem(null, 'prescription')).toBe('needDoctor');
    expect(rxProblem({ doctor_name: 'Dr. Ahmed', patient_name: ' ' }, 'prescription')).toBe('needPatient');
    expect(rxProblem({ doctor_name: 'Dr. Ahmed', patient_name: 'Sara' }, 'prescription')).toBeNull();
    expect(rxProblem({ doctor_name: 'Dr. Ahmed', patient_name: 'Sara' }, 'controlled')).toBe('needRxNo');
    expect(rxProblem({ doctor_name: 'Dr. Ahmed', patient_name: 'Sara', rx_no: 'RX-001' }, 'controlled')).toBeNull();
  });

  it('refuses an MRP of zero but allows no MRP', () => {
    const p = { generic_name: 'Paracetamol', strength: '500 mg', dosage_form: 'Tablet', schedule: 'otc', drap_reg_no: '', mrp: null };
    expect(pharmaProblem(p)).toBe('');
    expect(pharmaProblem({ ...p, mrp: '0' })).toBe('MRP must be more than zero.');
    expect(pharmaProblem({ ...p, mrp: '2.5' })).toBe('');
  });
});
