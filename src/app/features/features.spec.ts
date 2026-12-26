import { ItemRef } from '../shared/data/lookup.api';
import { blankItemLine, serialList, serialsMatch } from '../shared/util/doc-lines';
import { computeSaleTotals } from '../shared/util/totals';
import { breakBulkDifference, estimateUnitCost, scaleBomQty } from './assembly/assembly.api';
import { defaultPurpose, openItemLabel, previewRows } from './credit/receive-payment.page';
import { addMonths, defaultFirstDue, loanBody, loanSchedule } from './credit/loans.api';
import { validateItem } from './items/item-form.page';
import { ItemDetail, ItemUomRow, kindName, unusedFields, createRequest, patchRequest, simpleItemSchema, toFormSchema, valuesOf } from './items/items.api';
import { unitBody, unitChoices, unitProblem, unitText } from './items/units-card';
import { dualProblem, dualText } from './items/dual-unit-card';
import { toItemRef } from '../shared/data/lookup.api';
import { blankParty, validateParty } from './parties/parties.api';
import { computePurchaseTotals, estimatedCount, expiryLine, lotLine, quickPurchaseBody } from './purchase/quick-purchase.page';
import { addDays, quickSaleBody, saleLineInputs } from './sales/quick-sale.page';
import { costMethodOptions } from './items/costing-card';
import { lossReasons, writeOffBody } from './items/write-off.api';
import { unpackBody, unpackSummary } from './assembly/unpack.page';
import { combineBody, madeText } from './assembly/mix.page';
import { daysText, expiredValue } from './items/expiring.page';
import { warrantyText } from './items/serials.page';
import { axisValues, variantBody, variantCombos } from './items/variants-card';
import { breakBulkBody } from './assembly/break-bulk.page';
import { clean } from '../shared/util/body';
import { blankPart, laborOf, recipeBody, recipeCost, recipeKind } from './items/recipe.api';
import { ApprovalNote, OnApprovalRow, approvalBody, keptValue, outNotes, overdue, settleBody, settleProblem, settleRows, stillOut } from './sales/approval.api';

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

describe('Quick Purchase batches (pharmacy template)', () => {
  const panadol: ItemRef = { ...fan, id: 'pan', code: 'PAN', name: 'Panadol', tracking: 'lot', has_expiry: true };
  const syringe: ItemRef = { ...fan, id: 'syr', code: 'SYR', name: 'Syringe', tracking: 'lot', has_expiry: false };
  const form = (lines: ReturnType<typeof blankItemLine>[]) => ({
    vendorId: 'v', docDate: '2026-12-13', warehouseId: 'w', vendorRef: '', lines, charges: '', paidNow: '', method: 'cash' as const, payRef: '', dueDate: '',
  });

  it('asks for a batch only on batch items and an expiry only where the item keeps one', () => {
    const line = (item: ItemRef) => ({ ...blankItemLine(), item });
    expect([lotLine(line(panadol)), expiryLine(line(panadol))]).toEqual([true, true]);
    expect([lotLine(line(syringe)), expiryLine(line(syringe))]).toEqual([true, false]);
    expect([lotLine(line(fan)), expiryLine(line(fan))]).toEqual([false, false]);
  });

  it('sends batch and expiry for batch lines and leaves them out elsewhere', () => {
    const body = quickPurchaseBody(
      form([
        { ...blankItemLine(), item: panadol, qty: '10', price: '50', lot_no: ' B-2401 ', expiry_date: '2027-12-31' },
        { ...blankItemLine(), item: syringe, qty: '5', price: '20' },
        { ...blankItemLine(), item: fan, qty: '1', price: '2800', lot_no: 'ignored' },
      ]),
    );
    expect(body.lines.map((l) => [l.lot_no, l.expiry_date])).toEqual([
      ['B-2401', '2027-12-31'],
      [undefined, undefined],
      [undefined, undefined],
    ]);
  });

  it('estimates pieces from a sample count and sends it (Scenario 11: 20 pcs weigh 200 g → 1,000 pcs)', () => {
    const jewelry: ItemRef = { ...fan, id: 'jw', base_uom_id: 'g', base_uom_code: 'g', track_mode: 'dual', std_qty2_per_qty: '0.1', uoms: [{ uom_id: 'kg', code: 'kg', factor: '1000', precision: 3 }] };
    const line = { ...blankItemLine(), item: jewelry, uom_id: 'kg', qty: '10', price: '1000' };
    expect(estimatedCount(line)).toBe('1000');
    const sampled = { ...line, sample_qty: '20', sample_weight: '100' };
    expect(estimatedCount(sampled)).toBe('2000');
    const body = quickPurchaseBody(form([sampled, { ...blankItemLine(), item: fan, qty: '1', price: '2800', sample_qty: '5', sample_weight: '1' }]));
    expect([body.lines[0].sample_qty, body.lines[0].sample_weight]).toEqual(['20', '100']);
    expect(body.lines[1].sample_qty).toBeUndefined();
    expect(estimatedCount({ ...blankItemLine(), item: fan, qty: '1' })).toBe('');
  });

  it('records one IMEI per unit of a serial item (electronics) and none elsewhere', () => {
    const phone: ItemRef = { ...fan, id: 'a15', code: 'A15', name: 'Galaxy A15', tracking: 'serial' };
    expect(serialList(' IMEI-1, IMEI-2\nIMEI-3 ;IMEI-4 ')).toEqual(['IMEI-1', 'IMEI-2', 'IMEI-3', 'IMEI-4']);
    const line = { ...blankItemLine(), item: phone, qty: '2', price: '40000', serials: 'IMEI-1' };
    expect(serialsMatch(line)).toBeFalse();
    expect(serialsMatch({ ...line, serials: 'IMEI-1 IMEI-2' })).toBeTrue();
    expect(serialsMatch({ ...blankItemLine(), item: fan, qty: '1' })).toBeTrue();
    const body = quickPurchaseBody(form([{ ...line, serials: 'IMEI-1, IMEI-2' }, { ...blankItemLine(), item: fan, qty: '1', price: '2800', serials: 'x' }]));
    expect(body.lines.map((l) => l.serials)).toEqual([['IMEI-1', 'IMEI-2'], undefined]);
  });

  it('spreads freight by the chosen basis (Scenario 10a: by weight)', () => {
    const lines = [{ ...blankItemLine(), item: fan, qty: '1', price: '2800' }];
    expect(quickPurchaseBody({ ...form(lines), charges: '3000' }).charges).toEqual([{ charge_type: 'freight', amount: '3000.0000', alloc_method: 'value' }]);
    expect(quickPurchaseBody({ ...form(lines), charges: '3000', chargeShare: 'weight' }).charges![0].alloc_method).toBe('weight');
    expect(quickPurchaseBody({ ...form(lines), chargeShare: 'weight' }).charges).toBeUndefined();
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

describe('Mix and Repack (Scenario 10e)', () => {
  const g = (id: string, name: string): ItemRef => ({ ...rice, id, name, base_uom_id: 'g', base_uom_code: 'g', uoms: [{ uom_id: 'kg', code: 'kg', factor: '1000', precision: 3 }] });
  const jewelry = g('j', 'Mixed Jewelry');
  const beads = g('b', 'Beads');
  const mixItem = g('m', 'Jewelry Mix');
  const packet: ItemRef = { ...fan, id: 'p', name: 'Packet' };
  const packs: ItemRef = { ...fan, id: 'mp', name: 'Mix Packet 250 g' };
  const ins = [
    { _id: 1, item: jewelry, qty: '10', uom_id: 'kg' },
    { _id: 2, item: beads, qty: '20000', uom_id: 'g' },
    { _id: 3, item: null, qty: '', uom_id: '' },
  ];

  it('sends a mix as one output plus waste, units by code', () => {
    const body = combineBody('mix', 'w', '2027-01-10', ins, [{ _id: 4, item: mixItem, qty: '30000', waste: 'no' }], 'qty') as never as Record<string, unknown>;
    expect(body['inputs']).toEqual([{ item_id: 'j', qty: '10', uom: 'kg' }, { item_id: 'b', qty: '20000', uom: 'g' }]);
    expect(body['output']).toEqual({ item_id: 'm', qty: '30000', uom: 'g' });
    expect(body['waste']).toBeUndefined();
    expect(body['outputs']).toBeUndefined();
  });

  it('sends a repack with every output and the cost sharing', () => {
    const rIns = [{ _id: 1, item: mixItem, qty: '30', uom_id: 'kg' }, { _id: 2, item: packet, qty: '120', uom_id: 'pcs' }];
    const body = combineBody('repack', 'w', '2027-01-10', rIns, [{ _id: 4, item: packs, qty: '120', waste: 'no' }], 'qty') as never as Record<string, unknown>;
    expect(body['outputs']).toEqual([{ item_id: 'mp', qty: '120', uom: 'pcs', is_waste: undefined }]);
    expect(body['alloc_method']).toBe('qty');
  });

  it('describes what was made with its cost per unit', () => {
    const res = { outputs: [{ item_id: 'mp', lot_id: '', qty: '120.000000', qty2: '0', is_waste: false, unit_cost: '348.3333', cost: '41800.0000' }] } as never;
    expect(madeText(res, [{ _id: 1, item: packs, qty: '120', waste: 'no' }])).toEqual(['120 pcs Mix Packet 250 g cost 41,800.00 (348.3333 per pcs)']);
  });
});

describe('Assembly and Break Bulk helpers', () => {
  it('sends waste with no item, in the opened item\'s base unit (Scenario 10b)', () => {
    const bulk: ItemRef = { ...rice, id: 'j', base_uom_id: 'g', base_uom_code: 'g', uoms: [{ uom_id: 'kg', code: 'kg', factor: '1000', precision: 3 }] };
    const piece: ItemRef = { ...fan, id: 'pc' };
    const rows = [{ _id: 1, item: piece, qty: '480', waste: 'no' as const }];
    const body = clean(breakBulkBody('w', '2027-01-02', bulk, '10', 'kg', rows, 'qty', '400'));
    expect(body.input).toEqual({ item_id: 'j', qty: '10', uom: 'kg' });
    expect(body.outputs as unknown[]).toEqual([{ item_id: 'pc', qty: '480', uom: 'pcs' }, { qty: '400', uom: 'g', is_waste: true }]);
    expect(breakBulkBody('w', '2027-01-02', bulk, '10', 'kg', rows, 'qty').outputs.length).toBe(1);
  });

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

  it('shows only the Scenario 0 fields for a new item, keyed as the API expects', () => {
    expect(schema.sections.length).toBe(1);
    expect(schema.sections[0].fields.map((f) => f.key)).toEqual(['name', 'barcode', 'unit', 'cost_price', 'sale_price', 'category_id', 'reorder_level']);
    expect(schema.available_features).toEqual([]);
  });

  it('requires name, unit and sale price', () => {
    expect(Object.keys(validateItem(schema, {}))).toEqual(['name', 'unit', 'sale_price']);
    expect(validateItem(schema, { name: 'Fan', unit: 'pcs', sale_price: '3500' })).toEqual({});
  });

  it('does not require create-only fields when editing', () => {
    expect(Object.keys(validateItem(schema, {}, true))).toEqual(['name', 'sale_price']);
  });

  it('an ingredient has no sale price and a dish has no cost price', () => {
    expect(unusedFields('material')).toContain('sale_price');
    expect(unusedFields('combo')).toContain('cost_price');
    expect(unusedFields('stockable')).toEqual([]);
    expect(unusedFields('stockable', false)).toContain('sale_price');
    // Prices typed before the kind was changed are not sent.
    expect(createRequest({ name: 'Flour', unit: 'kg', item_type: 'material', sale_price: '9', cost_price: '120' })).toEqual({ name: 'Flour', unit: 'kg', sale_price: '0', cost_price: '120', is_sold: false });
    expect(createRequest({ name: 'Burger', unit: 'pcs', item_type: 'combo', sale_price: '650', cost_price: '99' })).toEqual({ name: 'Burger', unit: 'pcs', sale_price: '650', item_type: 'combo' });
    expect(kindName({ item_type: 'stockable', is_sold: false }, true)).toBe('Ingredient');
    expect(kindName({ item_type: 'combo' }, true)).toBe('Dish');
    expect(patchRequest(1, { name: 'Flour', sale_price: '0', is_sold: false }, { status: 'active', is_sold: true }).is_sold).toBeFalse();
    expect('is_sold' in patchRequest(1, { name: 'Flour', sale_price: '0', is_sold: true }, { status: 'active' })).toBeFalse();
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
    // Scenario 0: reorder level 75 goes with the new item.
    expect(createRequest({ name: 'Shampoo 200ml', unit: 'pcs', sale_price: '320', reorder_level: '75' })).toEqual({ name: 'Shampoo 200ml', unit: 'pcs', sale_price: '320', reorder_level: '75' });
  });

  it('patches only what the simple form can change, with the version', () => {
    expect(patchRequest(5, { name: 'Shampoo', sale_price: '320', category_id: null, reorder_level: '75' })).toEqual({ version: 5, name: 'Shampoo', sale_price: '320', category_id: null, reorder_level: '75' });
    expect(patchRequest(4, { name: 'Fan XL', unit: 'pcs', sale_price: '3900', cost_price: '1', category_id: '' })).toEqual({
      version: 4,
      name: 'Fan XL',
      sale_price: '3900',
      category_id: null,
    });
  });

  it('reads the form values from an item', () => {
    const item: ItemDetail = { id: 'i1', code: 'FAN', name: 'Fan', item_type: 'stock', category_id: 'cat1', base_uom_id: 'u1', base_uom: 'pcs', last_cost: '2800.0000', sale_price: '3500.0000', status: 'active', version: 2 };
    expect(valuesOf(item)).toEqual({ name: 'Fan', unit: 'pcs', cost_price: '2800.0000', sale_price: '3500.0000', category_id: 'cat1', reorder_level: '' });
    expect(valuesOf({ ...item, reorder_level: '75.000000' })['reorder_level']).toBe('75');
  });

  it('turns the server sections into the form, advanced sections with what they do', () => {
    const form = toFormSchema(
      { sections: [{ key: 'basic', fields: ['name', 'barcode', 'unit', 'cost_price', 'sale_price', 'category'] }, { key: 'lot', fields: ['lot_tracking', 'cost_by_lot'] }] },
      units,
      cats,
      { lot: true },
    );
    expect(form.sections[0].fields.map((f) => f.key)).toEqual(['name', 'barcode', 'unit', 'cost_price', 'sale_price', 'category_id', 'description', 'min_price', 'reorder_level']);
    expect(form.sections[1]).toEqual(jasmine.objectContaining({ id: 'lot', title: 'Batches (lots)', fields: [] }));
    expect(form.sections[1].note).toContain('batch number');
    // A section the web has no editor for yet still says what it covers.
    const bins = toFormSchema({ sections: [{ key: 'bins', fields: ['default_bin'] }] }, units, cats, { bins: true });
    expect(bins.sections[0].note).toBe('Covers default bin.');
    expect(form.available_features.find((f) => f.key === 'lot')?.enabled).toBeTrue();
    expect(form.available_features.find((f) => f.key === 'expiry')?.enabled).toBeFalse();
    expect(form.available_features.length).toBe(8);
  });

  it('shows an unknown basic field as text rather than dropping it', () => {
    const form = toFormSchema({ sections: [{ key: 'basic', fields: ['name', 'hs_code'] }] }, units, cats, null);
    expect(form.sections[0].fields[1]).toEqual({ key: 'hs_code', label: 'hs code', type: 'text' });
  });
});

describe('item units (Scenario 2) and count and weight', () => {
  const kg: ItemUomRow = { id: 'x1', uom_id: 'ub', uom: 'bag', factor: '25.000000', purchase_default: true, sales_default: false, sale_price: null };
  const all = [
    { id: 'uk', code: 'kg', name: 'Kilogram', precision: 3 },
    { id: 'ub', code: 'bag', name: 'Bag', precision: 0 },
    { id: 'uc', code: 'carton', name: 'Carton', precision: 0 },
  ];

  it('offers units other than the base unit and the ones the item has', () => {
    expect(unitChoices(all, 'kg', [kg])).toEqual([{ value: 'carton', label: 'Carton (carton)' }]);
  });

  it('needs a unit and a positive size', () => {
    expect(unitProblem({ uom: null, factor: '25' })).toBe('Choose the unit.');
    expect(unitProblem({ uom: 'bag', factor: '' })).toContain('how many');
    expect(unitProblem({ uom: 'bag', factor: '0' })).toContain('how many');
    expect(unitProblem({ uom: 'bag', factor: '25' })).toBeNull();
  });

  it('sends Bag = 25 kg as the purchase default, leaving an empty price out', () => {
    expect(unitBody({ uom: 'bag', factor: '25', buy: true, sell: false, price: '' })).toEqual({ uom: 'bag', factor: '25', purchase_default: true, sales_default: false });
    expect(unitBody({ uom: 'bag', factor: '25', buy: false, sell: true, price: '6400' })).toEqual({ uom: 'bag', factor: '25', purchase_default: false, sales_default: true, sale_price: '6400' });
    expect(unitText(kg, 'kg')).toBe('1 bag = 25 kg');
  });

  it('needs a different second unit and a usual conversion for count and weight', () => {
    expect(dualProblem({ secondary_uom: null, std: '0.8' }, 'pcs')).toBe('Choose the second unit.');
    expect(dualProblem({ secondary_uom: 'pcs', std: '0.8' }, 'pcs')).toContain('differ');
    expect(dualProblem({ secondary_uom: 'kg', std: '' }, 'pcs')).toContain('usually');
    expect(dualProblem({ secondary_uom: 'kg', std: '0.8' }, 'pcs')).toBeNull();
    expect(dualText('pcs', 'kg', '0.800000')).toBe('1 pcs ≈ 0.8 kg');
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

describe('Write Off (Scenario 8)', () => {
  const cream: ItemRef = { ...fan, id: 'cream', code: 'FC', name: 'Face Cream', tracking: 'lot', has_expiry: true };
  const box: ItemRef = { ...fan, id: 'box', code: 'GB', name: 'Gift Box' };

  it('offers only reasons that take stock out', () => {
    const all = [
      { id: '1', code: 'DAMAGED', name: 'Damaged', kind: 'damage', account_role: 'loss_damage' },
      { id: '2', code: 'EXPIRED', name: 'Expired', kind: 'expiry', account_role: 'loss_expiry' },
      { id: '3', code: 'FOUND', name: 'Found', kind: 'found', account_role: 'inventory_gain' },
      { id: '4', code: 'CORRECTION', name: 'Correction', kind: 'correction', account_role: 'inventory_gain' },
    ];
    expect(lossReasons(all).map((r) => r.code)).toEqual(['DAMAGED', 'EXPIRED']);
  });

  it('sends the reason and lines, a batch only for batch items, and drops empty lines', () => {
    const body = writeOffBody({
      warehouseId: 'w',
      date: '2026-12-13',
      reason: 'DAMAGED',
      notes: ' crushed in storage ',
      lines: [
        { ...blankItemLine(), item: box, qty: '5', lot_no: 'ignored' },
        { ...blankItemLine(), item: cream, qty: '2', lot_no: ' FC-01 ' },
        { ...blankItemLine(), item: cream, qty: '1' },
        { ...blankItemLine(), item: box, qty: '' },
        blankItemLine(),
      ],
    });
    expect(body.date).toBe('2026-12-13T00:00:00Z');
    expect(body.reason_code).toBe('DAMAGED');
    expect(body.notes).toBe('crushed in storage');
    expect(body.lines.map((l) => [l.item_id, l.qty, l.lot_no])).toEqual([
      ['box', '5', undefined],
      ['cream', '2', 'FC-01'],
      ['cream', '1', undefined],
    ]);
  });
});

describe('Unpack (Scenario 5)', () => {
  const giftSet: ItemRef = { ...fan, id: 'set', code: 'SET', name: 'Bridal Gift Set', item_type: 'kit' };

  it('leaves the labor mode out when the company setting applies', () => {
    expect(unpackBody('w', '2026-12-13', giftSet, '1', 'company', ' ')).toEqual({
      warehouse_id: 'w', date: '2026-12-13T00:00:00Z', item_id: 'set', qty: '1', labor_mode: undefined, notes: undefined,
    });
    expect(unpackBody('w', '2026-12-13', giftSet, '1', 'spread', 'customer changed mind').labor_mode).toBe('spread');
  });

  it('names the parts that came back with their share of the kit cost', () => {
    const s = unpackSummary(
      {
        id: 'u', doc_no: 'UNP-1', kind: 'unpack', journal_id: 'j', input_cost: '2300.0000', charge_cost: '0',
        output_cost: '2260.0000', waste_cost: '0', loss_cost: '40.0000', yield_pct: '100', inputs: [],
        outputs: [
          { item_id: 'neck', lot_id: '', qty: '1.000000', qty2: '0', is_waste: false, unit_cost: '1200', cost: '1200.0000' },
          { item_id: 'box', lot_id: '', qty: '1.000000', qty2: '0', is_waste: false, unit_cost: '50', cost: '50.0000' },
        ],
      },
      { neck: 'Necklace' },
    );
    expect(s.loss).toBe('40.0000');
    expect(s.lines).toEqual([
      { name: 'Necklace', qty: '1', cost: '1200.0000' },
      { name: 'box', qty: '1', cost: '50.0000' },
    ]);
  });
});

describe('Kit and combo parts (Scenarios 1, 4)', () => {
  const tea: ItemRef = { ...fan, id: 'tea', code: 'TEA', name: 'Tea', last_cost: '30.0000' };
  const biscuit: ItemRef = { ...fan, id: 'bis', code: 'BIS', name: 'Biscuit', last_cost: '20.0000' };
  const box: ItemRef = { ...fan, id: 'box', code: 'BOX', name: 'Gift Box', last_cost: '50.0000' };

  it('makes a kit an assembly recipe and a combo a virtual one', () => {
    expect([recipeKind('kit'), recipeKind('combo'), recipeKind('stockable')]).toEqual(['assembly', 'virtual', null]);
  });

  it('sends a combo without labor and a kit with labor and packing', () => {
    const rows = [
      { ...blankPart(), item: tea, qty: '1' },
      { ...blankPart(), item: biscuit, qty: '1' },
      { ...blankPart(), item: null, qty: '1' },
    ];
    const combo = recipeBody('c', 'combo', rows, '40');
    expect(combo.kind).toBe('virtual');
    expect(combo.charges).toBeUndefined();
    expect(combo.lines.map((l) => l.item_id)).toEqual(['tea', 'bis']);
    const kit = recipeBody('k', 'kit', [{ ...blankPart(), item: box, qty: '1', packing: 'yes' }], '40');
    expect(kit.kind).toBe('assembly');
    expect(kit.lines[0].is_packing).toBeTrue();
    expect(kit.charges).toEqual([{ type: 'labor', description: 'Labor', amount_per_unit: '40.0000' }]);
  });

  it('estimates the combo cost and margin from the last cost of the parts', () => {
    const c = recipeCost([{ ...blankPart(), item: tea, qty: '1' }, { ...blankPart(), item: biscuit, qty: '1' }], '', '70');
    expect(c).toEqual({ parts: '50.00', total: '50.00', margin: '20.00', marginPct: '28.6' });
  });

  it('reads the labor per unit of a saved recipe', () => {
    expect(laborOf(null)).toBe('');
    expect(laborOf({ charges: [{ type: 'labor', description: 'Labor', amount_per_unit: '40.0000' }] } as never)).toBe('40.00');
  });
});

describe('On Approval (Scenario 6)', () => {
  const necklace: ItemRef = { ...fan, id: 'nk', code: 'NK', name: 'Necklace', sale_price: '1800.0000' };

  it('gives 3 necklaces to Sara at 1,800, the price sent as typed', () => {
    const body = approvalBody({
      customerId: 'sara',
      warehouseId: 'wh',
      date: '2026-03-01',
      returnBy: '2026-03-08',
      notes: '  ',
      lines: [{ ...blankItemLine(), item: necklace, uom_id: 'pcs', qty: '3', price: '1800' }, blankItemLine()],
    });
    expect(body).toEqual({ customer_id: 'sara', warehouse_id: 'wh', date: '2026-03-01', return_by: '2026-03-08', lines: [{ item_id: 'nk', qty: '3', uom_id: 'pcs', unit_price: '1800.0000' }] });
  });

  it('lists Sara: 3 Necklace, 5,400 at sale price, one row per note', () => {
    const row = (item: string, name: string, qty: string, value: string): OnApprovalRow => ({
      approval_note_id: 'n1', doc_no: 'APR-000001', doc_date: '2026-03-01T00:00:00Z', return_by: '2026-03-08T00:00:00Z',
      customer_id: 'sara', customer_name: 'Sara', item_id: item, item_name: name, qty, sale_value: value,
    });
    const notes = outNotes([row('nk', 'Necklace', '3.000000', '5400.00'), row('rg', 'Ring', '1.000000', '900.00')]);
    expect(notes.length).toBe(1);
    expect(notes[0].items).toEqual([{ itemId: 'nk', name: 'Necklace', qty: '3' }, { itemId: 'rg', name: 'Ring', qty: '1' }]);
    expect(notes[0].value).toBe('6300.00');
    expect(overdue(notes[0].returnBy, '2026-03-08')).toBeFalse();
    expect(overdue(notes[0].returnBy, '2026-03-09')).toBeTrue();
    expect(overdue(null, '2030-01-01')).toBeFalse();
  });

  it('settles kept 1, returned 2: a 1,800 invoice on credit', () => {
    const note: ApprovalNote = {
      id: 'n1', doc_no: 'APR-000001', status: 'issued', customer_id: 'sara',
      lines: [
        { id: 'l1', item_id: 'nk', lot_id: '', qty: '3.000000', qty_kept: '0', qty_returned: '0', unit_price: '1800.000000' },
        { id: 'l2', item_id: 'rg', lot_id: '', qty: '1.000000', qty_kept: '1.000000', qty_returned: '0', unit_price: '900' },
      ],
    };
    const rows = settleRows(note, { nk: 'Necklace' });
    expect(rows.map((r) => [r.lineId, r.name, r.out])).toEqual([['l1', 'Necklace', '3']]);
    expect(settleProblem(rows)).toBe('Enter what was kept or returned.');
    const typed = [{ ...rows[0], kept: '1', returned: '2' }];
    expect(stillOut(typed[0])).toBe('0');
    expect(settleProblem(typed)).toBe('');
    expect(keptValue(typed)).toBe('1800.00');
    expect(settleBody('2026-03-05', typed, '', 'cash', false)).toEqual({ date: '2026-03-05', lines: [{ line_id: 'l1', kept: '1', returned: '2' }] });
    expect(settleProblem([{ ...rows[0], kept: '2', returned: '2' }])).toBe('Only 3 of Necklace is with the customer.');
  });

  it('takes money paid now up to the kept value, and none when all came back', () => {
    const row = { lineId: 'l1', name: 'Necklace', out: '3', price: '1800', kept: '1', returned: '2' };
    expect(settleBody('2026-03-05', [row], '2000', 'cash', true)).toEqual({
      date: '2026-03-05', lines: [{ line_id: 'l1', kept: '1', returned: '2' }], payments: [{ method: 'cash', amount: '1800.0000' }], override_credit: true,
    });
    const back = { ...row, kept: '', returned: '3' };
    expect(settleBody('2026-03-05', [back], '500', 'cash', false).payments).toBeUndefined();
  });
});

describe('Lend Cash and loan repayment (Scenario 7)', () => {
  it('plans 10,000 in 4 monthly installments of 2,500, month ends kept', () => {
    expect(loanSchedule('10000', 4, 'monthly', '2027-01-31')).toEqual([
      { no: 1, due: '2027-01-31', amount: '2500.00' },
      { no: 2, due: '2027-02-28', amount: '2500.00' },
      { no: 3, due: '2027-03-31', amount: '2500.00' },
      { no: 4, due: '2027-04-30', amount: '2500.00' },
    ]);
  });

  it('cuts each part to 2 decimals and gives the rest to the last, as the server', () => {
    expect(loanSchedule('100', 3, 'weekly', '2027-01-01').map((p) => [p.due, p.amount])).toEqual([
      ['2027-01-01', '33.33'],
      ['2027-01-08', '33.33'],
      ['2027-01-15', '33.34'],
    ]);
    expect(loanSchedule('', 3, 'monthly', '2027-01-01')).toEqual([]);
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29');
    expect(defaultFirstDue('2026-12-01', 'monthly')).toBe('2027-01-01');
    expect(defaultFirstDue('2026-12-01', 'weekly')).toBe('2026-12-08');
  });

  it('sends the loan with at least one installment', () => {
    expect(loanBody({ customerId: 'bilal', date: '2026-12-01', amount: '10000', method: 'cash', installments: '4', frequency: 'monthly', firstDue: '2026-12-31', notes: ' ' })).toEqual({
      party_id: 'bilal', date: '2026-12-01', principal: '10000.0000', method: 'cash', installments: 4, frequency: 'monthly', first_due: '2026-12-31',
    });
    expect(loanBody({ customerId: 'b', date: '2026-12-01', amount: '5', method: 'bank', installments: '', frequency: 'weekly', firstDue: '', notes: '' }).installments).toBe(1);
  });

  it('starts Receive Payment on loan repayment when only a loan is owed', () => {
    const base = { party_id: 'p', balance: '0', loan_balance: '5000', overdue: '0', unused_credit: '0', credit_limit: '0', available_credit: '0', open_items: [], loan_items: [] };
    const bill = { id: 'b', doc_no: 'SI-1', doc_date: '2026-12-01', due_date: '2026-12-31', amount: '100', open_amount: '100' };
    expect(defaultPurpose(base)).toBe('loan');
    expect(defaultPurpose({ ...base, open_items: [bill] })).toBe('bills');
    expect(defaultPurpose({ ...base, loan_balance: '0' })).toBe('bills');
    expect(defaultPurpose(null)).toBe('bills');
    expect(openItemLabel({ ...bill, doc_no: 'LN-000001', installment_no: 2 })).toBe('LN-000001 · 2');
    expect(openItemLabel(bill)).toBe('SI-1');
  });
});

describe('Costing and batches (Scenario 3)', () => {
  const notebook: ItemRef = { ...fan, id: 'nb', code: 'NB', name: 'Notebook', tracking: 'lot', sale_price: '80.0000' };
  const form = (lot: string) => ({
    customerId: '', warehouseId: 'wh', docDate: '2026-12-13', dueDate: '', paid: '4000', override: false,
    payments: [{ method: 'cash' as const, amount: '4000' }],
    lines: [{ ...blankItemLine(), item: notebook, uom_id: 'pcs', qty: '50', price: '80', lot_id: lot }],
  });

  it('sells from the batch chosen on the line, or leaves the batch to the server', () => {
    expect(quickSaleBody(form('lot-x')).lines[0].lot_id).toBe('lot-x');
    expect('lot_id' in quickSaleBody(form('')).lines[0]).toBeFalse();
  });

  it('offers the company setting first, named when known', () => {
    expect(costMethodOptions('fifo')[0]).toEqual({ value: '', label: 'Company setting (First in, first out (FIFO))' });
    expect(costMethodOptions(null)[0].label).toBe('Company setting');
    expect(costMethodOptions('wavg').map((o) => o.value)).toEqual(['', 'wavg', 'fifo', 'fefo']);
  });
});

describe('Stock → Expiring (pharmacy)', () => {
  it('says how long a batch has and what the expired ones are worth', () => {
    expect([daysText(-3), daysText(-1), daysText(0), daysText(1), daysText(40)]).toEqual(['Expired 3 days ago', 'Expired 1 day ago', 'Expires today', '1 day left', '40 days left']);
    const row = (days: number, value: string | null) => ({ days_left: days, value }) as never;
    expect(expiredValue([row(-2, '120.5000'), row(-1, null), row(10, '999.0000')])).toBe('120.50');
  });
});

describe('Stock → Serial numbers (electronics)', () => {
  it('says how much warranty a sold unit has left', () => {
    expect(warrantyText(null, '2026-12-13')).toBe('');
    expect(warrantyText('2027-12-13', '2026-12-13')).toBe('Under warranty, 365 days left');
    expect(warrantyText('2026-12-14', '2026-12-13')).toBe('Under warranty, 1 day left');
    expect(warrantyText('2026-12-01', '2026-12-13')).toBe('Warranty ended');
    expect(warrantyText('2027-12-13T00:00:00Z', '2026-12-13')).toBe('Under warranty, 365 days left');
  });
});

describe('Item → Sizes and colours (apparel)', () => {
  it('makes every size × colour combination and sends only the barcodes and prices given', () => {
    expect(axisValues(' S, M ,, S,L ')).toEqual(['S', 'M', 'L']);
    expect(variantCombos('', '')).toEqual([]);
    expect(variantCombos('S, M', '')).toEqual([['S'], ['M']]);
    expect(variantCombos('S, M', 'Black, White')).toEqual([['S', 'Black'], ['S', 'White'], ['M', 'Black'], ['M', 'White']]);
    const body = variantBody('S, M', 'Black', { 'M/Black': { barcode: ' 111 ', price: '1500' }, 'S/Black': { barcode: ' ' }, 'L/Red': { barcode: '9' } });
    expect(body.axes).toEqual([{ attribute: 'size', values: ['S', 'M'] }, { attribute: 'colour', values: ['Black'] }]);
    expect(body.overrides).toEqual({ 'M/Black': { barcode: '111', sale_price: '1500' } });
  });
});
