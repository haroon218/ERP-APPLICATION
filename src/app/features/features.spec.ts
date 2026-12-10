import { ItemRef } from '../shared/data/lookup.api';
import { blankItemLine } from '../shared/util/doc-lines';
import { computeSaleTotals } from '../shared/util/totals';
import { breakBulkDifference, estimateUnitCost, scaleBomQty } from './assembly/assembly.api';
import { previewRows } from './credit/receive-payment.page';
import { validateItem } from './items/item-form.page';
import { ItemDetail, createRequest, patchRequest, simpleItemSchema, toFormSchema, valuesOf } from './items/items.api';
import { toItemRef } from '../shared/data/lookup.api';
import { blankParty, validateParty } from './parties/parties.api';
import { computePurchaseTotals } from './purchase/quick-purchase.page';
import { addDays, saleLineInputs } from './sales/quick-sale.page';

const fan: ItemRef = {
  id: 'fan',
  code: 'FAN',
  name: 'Fan',
  item_type: 'stock',
  base_uom_id: 'pcs',
  base_uom_code: 'pcs',
  base_uom_precision: 0,
  sale_price: '3500.0000',
  last_cost: '2800.0000',
  tracking: 'none',
  track_mode: 'qty_only',
  uoms: [],
};
const rice: ItemRef = { ...fan, id: 'rice', code: 'RICE', name: 'Rice', base_uom_id: 'kg', base_uom_code: 'kg', base_uom_precision: 3, sale_price: '260.0000' };

describe('Quick Sale screen logic', () => {
  it('turns grid lines into totals inputs and skips unfinished lines', () => {
    const lines = [
      { ...blankItemLine(), item: fan, uom_id: 'pcs', qty: '6', price: '3500', amount: '21000.00' },
      { ...blankItemLine(), item: rice, uom_id: 'kg', qty: '1.923', price: '260', amount: '500', by_amount: true },
      { ...blankItemLine(), item: fan, uom_id: 'pcs', qty: '', price: '3500' },
      blankItemLine(),
    ];
    const inputs = saleLineInputs(lines);
    expect(inputs.length).toBe(2);
    expect(inputs[0]).toEqual({ qty: '6', unitPrice: '3500', qtyPrecision: 0 });
    expect(inputs[1]).toEqual({ qty: 0, unitPrice: '260', amount: '500', qtyPrecision: 3 });
  });

  it('totals a mixed sale with a part payment', () => {
    const lines = [
      { ...blankItemLine(), item: fan, uom_id: 'pcs', qty: '6', price: '3500', amount: '21000.00' },
      { ...blankItemLine(), item: rice, uom_id: 'kg', qty: '1.923', price: '260', amount: '500', by_amount: true },
    ];
    const t = computeSaleTotals(saleLineInputs(lines), ['10000']);
    expect(t.total).toBe('21500.00');
    expect(t.onCredit).toBe('11500.00');
    expect(t.status).toBe('partly_paid');
  });

  it('works out a due date from credit days', () => {
    expect(addDays('2026-01-15', 30)).toBe('2026-02-14');
    expect(addDays('2026-12-20', 15)).toBe('2027-01-04');
    expect(addDays('2026-03-01', 0)).toBe('2026-03-01');
  });
});

describe('Quick Purchase totals', () => {
  it('adds charges and leaves the unpaid part payable', () => {
    expect(computePurchaseTotals(['28000.00', '5000.00'], '1500', '10000')).toEqual({
      subtotal: '33000.00',
      charges: '1500.00',
      total: '34500.00',
      paid: '10000.00',
      payable: '24500.00',
    });
  });

  it('is fully payable when nothing is paid', () => {
    expect(computePurchaseTotals(['100.10', '200.20'], '', '').payable).toBe('300.30');
  });
});

describe('Receive Payment preview rows', () => {
  const bills = [
    { id: 'b', doc_no: 'SI-2', doc_date: '2026-02-01', due_date: '2026-03-03', amount: '8000.0000', open_amount: '8000.0000' },
    { id: 'a', doc_no: 'SI-1', doc_date: '2026-01-01', due_date: '2026-01-31', amount: '11000.0000', open_amount: '11000.0000' },
  ];

  it('lists bills oldest first with what the payment pays and what is left', () => {
    const rows = previewRows(bills, [{ open_item_id: 'a', amount: '11000.0000' }, { open_item_id: 'b', amount: '4000.0000' }], '2026-03-10');
    expect(rows.map((r) => r.item.doc_no)).toEqual(['SI-1', 'SI-2']);
    expect(rows.map((r) => r.pays)).toEqual(['11000.00', '4000.00']);
    expect(rows.map((r) => r.left)).toEqual(['0.00', '4000.00']);
    expect(rows.map((r) => r.overdueDays)).toEqual([38, 7]);
  });

  it('shows untouched bills as fully open', () => {
    const rows = previewRows(bills, [], '2026-01-10');
    expect(rows.map((r) => r.left)).toEqual(['11000.00', '8000.00']);
    expect(rows[0].overdueDays).toBeLessThan(0);
  });
});

describe('Assembly and Break Bulk helpers', () => {
  it('scales a recipe line to the quantity being made', () => {
    expect(scaleBomQty('2', '1', '10', 0)).toBe('20');
    expect(scaleBomQty('0.25', '1', '3', 3)).toBe('0.75');
    expect(scaleBomQty('1', '3', '1', 3)).toBe('0.333');
    expect(scaleBomQty('1', '0', '5', 3)).toBe('');
  });

  it('estimates the cost per unit made, with charges', () => {
    expect(estimateUnitCost(['1500.00', '700.00', '300.00'], '250', '10')).toEqual({ total: '2750.00', perUnit: '275.0000' });
    expect(estimateUnitCost(['100'], '', '3').perUnit).toBe('33.3333');
    expect(estimateUnitCost(['100'], '', '0').perUnit).toBe('');
  });

  it('reports what a break bulk leaves unaccounted', () => {
    expect(breakBulkDifference('50', ['25', '20', '4.5'])).toBe('0.5');
    expect(breakBulkDifference('50', ['30', '20'])).toBe('0');
    expect(breakBulkDifference('50', ['30', '25'])).toBe('-5');
  });
});

describe('item form', () => {
  const units = [{ value: 'pcs', label: 'Piece (pcs)' }];
  const cats = [{ value: 'cat1', label: 'Fans' }];
  const schema = simpleItemSchema(units, cats);

  it('shows only the six simple fields for a new item, keyed as the API expects', () => {
    expect(schema.sections.length).toBe(1);
    expect(schema.sections[0].fields.map((f) => f.key)).toEqual(['name', 'barcode', 'unit', 'cost_price', 'sale_price', 'category_id']);
    expect(schema.available_features).toEqual([]);
  });

  it('requires name, unit and sale price', () => {
    expect(Object.keys(validateItem(schema, {}))).toEqual(['name', 'unit', 'sale_price']);
    expect(validateItem(schema, { name: 'Fan', unit: 'pcs', sale_price: '3500' })).toEqual({});
  });

  it('does not require create-only fields when editing', () => {
    expect(Object.keys(validateItem(schema, {}, true))).toEqual(['name', 'sale_price']);
  });

  it('builds the create body without empty values', () => {
    expect(createRequest({ name: ' Fan ', unit: 'pcs', sale_price: '3500', barcode: '', cost_price: '', category_id: null })).toEqual({
      name: 'Fan',
      unit: 'pcs',
      sale_price: '3500',
    });
    expect(createRequest({ name: 'Fan', unit: 'pcs', sale_price: '3500', barcode: '899', cost_price: '2800', category_id: 'cat1' })).toEqual({
      name: 'Fan',
      unit: 'pcs',
      sale_price: '3500',
      barcode: '899',
      cost_price: '2800',
      category_id: 'cat1',
    });
  });

  it('patches only what the simple form can change, with the version', () => {
    expect(patchRequest(4, { name: 'Fan XL', unit: 'pcs', sale_price: '3900', cost_price: '1', category_id: '' })).toEqual({
      version: 4,
      name: 'Fan XL',
      sale_price: '3900',
      category_id: null,
    });
  });

  it('reads the form values from an item', () => {
    const item: ItemDetail = { id: 'i1', code: 'FAN', name: 'Fan', item_type: 'stock', category_id: 'cat1', base_uom_id: 'u1', base_uom: 'pcs', last_cost: '2800.0000', sale_price: '3500.0000', status: 'active', version: 2 };
    expect(valuesOf(item)).toEqual({ name: 'Fan', unit: 'pcs', cost_price: '2800.0000', sale_price: '3500.0000', category_id: 'cat1' });
  });

  it('turns the server sections into the form, advanced sections as notes', () => {
    const form = toFormSchema(
      { sections: [{ key: 'basic', fields: ['name', 'barcode', 'unit', 'cost_price', 'sale_price', 'category'] }, { key: 'lot', fields: ['lot_tracking', 'cost_by_lot'] }] },
      units,
      cats,
      { lot: true },
    );
    expect(form.sections[0].fields.map((f) => f.key)).toEqual(['name', 'barcode', 'unit', 'cost_price', 'sale_price', 'category_id']);
    expect(form.sections[1]).toEqual(jasmine.objectContaining({ id: 'lot', title: 'Batches (lots)', fields: [], note: 'Covers batch tracking, cost by batch.' }));
    expect(form.available_features.find((f) => f.key === 'lot')?.enabled).toBeTrue();
    expect(form.available_features.find((f) => f.key === 'expiry')?.enabled).toBeFalse();
    expect(form.available_features.length).toBe(8);
  });

  it('shows an unknown basic field as text rather than dropping it', () => {
    const form = toFormSchema({ sections: [{ key: 'basic', fields: ['name', 'hs_code'] }] }, units, cats, null);
    expect(form.sections[0].fields[1]).toEqual({ key: 'hs_code', label: 'hs code', type: 'text' });
  });
});

describe('item picker rows', () => {
  it('fills picker fields from a plain item record', () => {
    const ref = toItemRef({ id: 'i1', code: 'FAN', name: 'Fan', base_uom_id: 'u1', base_uom: 'pcs', sale_price: '3500.0000', last_cost: '2800.0000' });
    expect(ref).toEqual(
      jasmine.objectContaining({ base_uom_code: 'pcs', base_uom_precision: 3, uoms: [], tracking: 'none', track_mode: 'qty_only', sale_price: '3500.0000' }),
    );
  });
});

describe('party form', () => {
  it('starts a customer or a vendor with no credit limit', () => {
    expect(blankParty('customer')).toEqual(jasmine.objectContaining({ is_customer: true, is_vendor: false, credit_limit: '0', credit_days: 0 }));
    expect(blankParty('vendor').is_vendor).toBeTrue();
  });

  it('requires a name', () => {
    expect(validateParty(blankParty('customer'))).toEqual({ name: 'Name is required.' });
  });

  it('checks the email and the credit days', () => {
    const p = { ...blankParty('customer'), name: 'Ali Traders', email: 'not-an-email', credit_days: 400 };
    expect(Object.keys(validateParty(p))).toEqual(['email', 'credit_days']);
    expect(validateParty({ ...p, email: 'ali@example.test', credit_days: 30 })).toEqual({});
  });
});
