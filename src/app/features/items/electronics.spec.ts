import { addAccessory } from './accessories-card';
import { SerialRow, eventText, warrantyCardHtml } from './serials.page';
import { WarrantyClaim, backProblem, claimProblem, claimStage } from './warranty-claims.page';

const claim = (over: Partial<WarrantyClaim>): WarrantyClaim => ({
  id: 'c1',
  doc_no: 'WC-000001',
  serial_id: 's1',
  serial_no: 'IMEI-2',
  item_code: 'PHONE',
  item_name: 'Smartphone X',
  customer_name: 'Ali',
  invoice_no: 'INV-000001',
  received_on: '2027-01-04',
  problem: 'Screen flickers',
  in_warranty: true,
  warranty_until: '2028-01-02',
  status: 'received',
  vendor_name: '',
  rma_no: '',
  sent_on: null,
  back_on: null,
  outcome: '',
  replacement_serial_no: '',
  resolution: '',
  delivered_on: null,
  ...over,
});

describe('Electronics (X7)', () => {
  it('asks for the serial and the problem before taking a unit in', () => {
    expect(claimProblem(' ', 'x')).toBe('Scan or type the IMEI / serial number.');
    expect(claimProblem('IMEI-2', ' ')).toBe('Say what is wrong with the unit.');
    expect(claimProblem('IMEI-2', 'Screen flickers')).toBeNull();
  });

  it('needs the new serial only when the unit was replaced', () => {
    expect(backProblem('', '')).toBe('Choose what came back.');
    expect(backProblem('replaced', ' ')).toBe('Scan or type the IMEI / serial of the new unit.');
    expect(backProblem('replaced', 'IMEI-9')).toBeNull();
    expect(backProblem('repaired', '')).toBeNull();
  });

  it('says where a claim stands', () => {
    expect(claimStage(claim({}))).toBe('Received');
    expect(claimStage(claim({ status: 'at_vendor', rma_no: 'RMA-000001' }))).toBe('At the vendor · RMA-000001');
    expect(claimStage(claim({ status: 'ready', rma_no: 'RMA-000001', outcome: 'replaced', replacement_serial_no: 'IMEI-9' }))).toBe('Ready to collect · replaced by IMEI-9');
    expect(claimStage(claim({ status: 'delivered', outcome: 'repaired' }))).toBe('Delivered · repaired');
  });

  it('tells a unit’s history in words', () => {
    expect(eventText('purchased')).toBe('Bought');
    expect(eventText('sent_to_vendor')).toBe('Sent to the vendor');
    expect(eventText('something_new')).toBe('something new');
  });

  it('prints a warranty card with the unit, the customer and the warranty end, escaping text', () => {
    const r: SerialRow = {
      id: 's9',
      serial_no: 'IMEI-9',
      item_code: 'PHONE',
      item_name: 'Smartphone <X>',
      status: 'sold',
      cost: '40000',
      purchased_at: '2027-01-01T00:00:00Z',
      bill_no: 'BILL-1',
      sold_at: '2027-01-02T00:00:00Z',
      invoice_id: 'i1',
      invoice_no: 'INV-000001',
      customer_name: '',
      warranty_until: '2028-01-02T00:00:00Z',
    };
    const html = warrantyCardHtml('Tech & Co', r);
    expect(html).toContain('Tech &amp; Co');
    expect(html).toContain('Smartphone &lt;X&gt; (PHONE)');
    expect(html).toContain('<td>IMEI-9</td>');
    expect(html).toContain('<td>Walk-in</td>');
    expect(html).toContain('<td>2028-01-02</td>');
  });

  it('adds an accessory once, never the item itself', () => {
    const cse = { id: 'case', code: 'CASE', name: 'Case', sale_price: '1500' };
    const list = addAccessory([], 'phone', cse);
    expect(list.map((a) => a.code)).toEqual(['CASE']);
    expect(addAccessory(list, 'phone', cse)).toBe(list);
    expect(addAccessory(list, 'phone', { id: 'phone', code: 'PHONE', name: 'Phone', sale_price: '1' })).toBe(list);
  });
});
