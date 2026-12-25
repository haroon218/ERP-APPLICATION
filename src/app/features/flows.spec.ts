import { ItemRef } from '../shared/data/lookup.api';
import { moneyOrDash } from '../shared/util/decimal';
import { csvName } from '../shared/util/download';
import { storyTiles } from './items/item-story.page';
import { ItemStory, reorderState, stockQuery, storySections } from './items/items.api';
import { onHandText } from './items/stock.page';
import { reportCell, reportColumns } from './reports/report-columns';
import { groupCatalog } from './reports/reports.api';
import { materialsToIssue, workOrderActions } from './assembly/mfg.api';
import { traceIndent } from './assembly/lot-trace.page';
import { completeBody, issueBody } from './assembly/work-order-detail.page';
import { workOrderBody } from './assembly/work-order-form.page';
import { clock } from './hr/attendance.page';
import { validateEmployee } from './hr/employee-form.page';
import { Employee, EmployeeForm, NIL_UUID, employeeBody, hoursMinutes, idOrNone } from './hr/hr.api';
import { leaveBody, leaveTypeOptions } from './hr/leave.page';
import { payslipSections, runActions, runBody } from './payroll/payroll.api';
import { payGroupOptions } from './payroll/run-list.page';
import { billPayState } from './purchase/bill-list.page';
import { orderActions } from './purchase/order-detail.page';
import { payVendorBody, payableToOpenItem } from './purchase/pay-vendor.page';
import { payablesTotals } from './purchase/payables.page';
import { Order, Payable } from './purchase/purchase.api';
import { receiveBody, receiveRows } from './purchase/receive.page';
import { countVariance } from './wms/count-sheet.page';
import { countBody } from './wms/counts.page';
import { putawayBody } from './wms/putaway.page';
import { asnFromOrder, receiptLines } from './wms/receiving.page';
import { packBody, packLots, packPlan, pickBody, pickOrder, shipRows, shipStep } from './wms/ship.util';
import { SlipCarton, WmsTask } from './wms/wms.api';
import { taskLeft } from './wms/tasks.page';
import { transferBody } from './wms/transfers.page';

const item = (id: string): ItemRef => ({
  id,
  code: id.toUpperCase(),
  name: id,
  item_type: 'stock',
  base_uom_id: 'pcs',
  base_uom_code: 'pcs',
  base_uom_precision: 0,
  sale_price: '0',
  last_cost: '0',
  tracking: 'none',
  track_mode: 'qty_only',
  uoms: [],
});

const ID = '0193b3a2-7c1e-7d4a-9b2f-1a2b3c4d5e6f';

describe('purchase flow helpers', () => {
  it('offers the order actions the backend allows in each status', () => {
    expect(orderActions('draft')).toEqual(['submit', 'approve', 'cancel']);
    expect(orderActions('approved')).toEqual(['close', 'cancel']);
    expect(orderActions('partially_received')).toEqual(['close']);
    expect(orderActions('closed')).toEqual([]);
  });

  it('prefills the receive screen with what is still to come, in the ordered unit', () => {
    const order = {
      lines: [
        { id: 'l1', entered_uom_id: 'box', uom_factor: '12', qty: '120', qty_received: '24' },
        { id: 'l2', entered_uom_id: '', uom_factor: '1', qty: '5', qty_received: '5' },
      ],
    } as unknown as Order;
    const rows = receiveRows(order);
    expect(rows.length).toBe(1);
    expect(rows[0].open).toBe('8');
    rows[0].qty = '3';
    rows[0].lot_no = ' L-7 ';
    expect(receiveBody('2026-12-10', '', rows)).toEqual({
      doc_date: '2026-12-10',
      vendor_ref: undefined,
      lines: [{ po_line_id: 'l1', entered_qty: '3', entered_uom_id: 'box', lot_no: 'L-7', expiry_date: undefined }],
    });
  });

  it('labels a bill by what is still to pay', () => {
    expect(billPayState({ status: 'posted', total: '1000', open_amount: '1000' }).label).toBe('Unpaid');
    expect(billPayState({ status: 'posted', total: '1000', open_amount: '400' }).label).toBe('Part paid');
    expect(billPayState({ status: 'posted', total: '1000', open_amount: '0' }).label).toBe('Paid');
    expect(billPayState({ status: 'cancelled', total: '1000', open_amount: '1000' }).label).toBe('Cancelled');
  });

  it('totals payables and turns them into open items with plain dates', () => {
    const p: Payable = {
      open_item_id: 'oi1', vendor_id: 'v', vendor_name: 'V', source_type: 'purchase.bill', source_id: 'b', doc_no: 'PB-1',
      doc_date: '2026-11-01T00:00:00Z', due_date: '', amount: '5000.0000', open_amount: '3000.0000', days_overdue: 10, overdue: true,
    };
    expect(payablesTotals([p, { ...p, open_amount: '1500.5000', overdue: false }])).toEqual({ open: '4500.50', overdue: '3000.00' });
    expect(payableToOpenItem(p)).toEqual({ id: 'oi1', doc_no: 'PB-1', doc_date: '2026-11-01', due_date: '2026-11-01', amount: '5000.0000', open_amount: '3000.0000' });
  });

  it('sends a vendor payment with money as a decimal string and no empty fields', () => {
    const body = payVendorBody({ vendorId: 'v', docDate: '2026-12-10', method: 'cash', amount: '2500', reference: ' ', notes: '', allocations: [] });
    expect(body).toEqual({ vendor_id: 'v', doc_date: '2026-12-10', method: 'cash', amount: '2500.0000', reference: undefined, notes: undefined, allocations: undefined });
  });
});

describe('make flow helpers', () => {
  it('builds the work order body with RFC 3339 dates', () => {
    const body = workOrderBody({ warehouseId: 'w', date: '2026-12-10', itemId: 'fan', qty: '25', manualIssue: false, plannedStart: '', plannedEnd: '2026-12-12', notes: '' });
    expect(body).toEqual({
      warehouse_id: 'w',
      date: '2026-12-10T00:00:00Z',
      item_id: 'fan',
      qty: '25.000000',
      manual_issue: undefined,
      planned_start: undefined,
      planned_end: '2026-12-12T00:00:00Z',
      notes: undefined,
    });
  });

  it('issues only what the work order still needs', () => {
    const left = materialsToIssue({
      materials: [
        { item_id: 'motor', uom: 'pcs', qty_required: '10', qty_issued: '4', cost_issued: '0' },
        { item_id: 'blade', uom: 'pcs', qty_required: '30', qty_issued: '31', cost_issued: '0' },
      ],
    });
    expect(left).toEqual([{ item_id: 'motor', uom: 'pcs', qty: '6.000000' }]);
    expect(issueBody('2026-12-10', [...left, { item_id: 'x', uom: 'pcs', qty: '' }])).toEqual({ date: '2026-12-10T00:00:00Z', lines: [{ item_id: 'motor', qty: '6.000000' }] });
  });

  it('completes with optional scrap, lot and final flag left out when empty', () => {
    expect(completeBody('2026-12-10', '10', '0', '', '', false)).toEqual({
      date: '2026-12-10T00:00:00Z', qty: '10.000000', scrap_qty: undefined, lot_no: undefined, expiry_date: undefined, final: undefined,
    });
    expect(completeBody('2026-12-10', '10', '1', 'L1', '2027-06-30', true).scrap_qty).toBe('1.000000');
  });

  it('offers cancel only before anything was issued or made', () => {
    expect(workOrderActions({ status: 'planned', wip_issued: '0', qty_done: '0' })).toEqual(['release', 'cancel']);
    expect(workOrderActions({ status: 'released', wip_issued: '0', qty_done: '0' })).toContain('cancel');
    expect(workOrderActions({ status: 'released', wip_issued: '100', qty_done: '0' })).not.toContain('cancel');
    expect(workOrderActions({ status: 'done', wip_issued: '100', qty_done: '10' })).toEqual(['close']);
    expect(traceIndent({ depth: 2 })).toBe('40px');
  });
});

describe('warehouse flow helpers', () => {
  it('announces the open lines of a purchase order in base units', () => {
    const body = asnFromOrder(
      { id: 'po', doc_no: 'PO-1', vendor_id: 'v', vendor_name: 'V', warehouse_id: 'w', lines: [
        { id: 'l1', item_id: 'fan', item_name: 'Fan', qty: '10', qty_received: '4' },
        { id: 'l2', item_id: 'rice', item_name: 'Rice', qty: '5', qty_received: '5' },
      ] },
      'w', '2026-12-12', '', '5',
    );
    expect(body.source_type).toBe('purchase.order');
    expect(body.expected_date).toBe('2026-12-12T00:00:00Z');
    expect(body.over_pct).toBeUndefined();
    expect(body.under_pct).toBe('5');
    expect(body.lines).toEqual([{ item_id: 'fan', source_line_id: 'l1', qty: '6.000000' }]);
    expect(receiptLines([{ line_id: 'a', qty: '2' }, { line_id: 'b', qty: '0' }])).toEqual([{ line_id: 'a', qty: '2.000000' }]);
  });

  it('links putaway to the goods receipt and skips empty rows', () => {
    const body = putawayBody('w', null, 'grn1', [
      { _id: 1, item: item('fan'), lots: [], lotId: null, qty: '3' },
      { _id: 2, item: null, lots: [], lotId: null, qty: '1' },
    ]);
    expect(body).toEqual({ warehouse_id: 'w', from_bin_id: undefined, source_type: 'purchase.grn', source_id: 'grn1', lines: [{ item_id: 'fan', lot_id: undefined, qty: '3.000000' }] });
  });

  it('picks and packs one order', () => {
    const order = pickOrder('sales.order', ID, [{ item_id: 'fan', toPick: '2' }, { item_id: 'rice', toPick: '0' }]);
    const nothing = pickOrder('sales.order', 'o2', [{ item_id: 'rice', toPick: '0' }]);
    expect(pickBody('w', 'single', null, [order, nothing])).toEqual({
      warehouse_id: 'w', strategy: 'single', staging_bin_id: undefined, orders: [{ source_type: 'sales.order', source_id: ID, lines: [{ item_id: 'fan', qty: '2.000000' }] }],
    });
    const carton = { type: '', weight: '', length: '', width: '0', height: '' };
    const pack = packBody('w', 'sales.order', ID, null, carton, [{ item_id: 'fan', lot_id: '', qty: '2' }, { item_id: 'rice', lot_id: 'l1', qty: '' }]);
    expect(pack.carton_type).toBeUndefined();
    expect(pack.weight).toBeUndefined();
    expect(pack.width).toBeUndefined();
    expect(pack.lines).toEqual([{ item_id: 'fan', lot_id: undefined, qty: '2.000000' }]);
  });

  describe('packing by lot', () => {
    const codes = { fan: 'FAN', rice: 'RICE' };
    const task = (item_id: string, qty: string, qty_done: string, lot_id = NIL_UUID, status = 'done') => ({ item_id, lot_id, qty, qty_done, status }) as WmsTask;
    const carton = (item_code: string, lot_no: string, qty: string, status = 'packed') => ({ status, lines: [{ item_code, lot_no, qty }] }) as unknown as SlipCarton;

    it('leaves what is picked and in no carton, lot by lot', () => {
      const tasks = [task('rice', '5', '5', 'l1'), task('rice', '3', '3', 'l2'), task('fan', '2', '1', NIL_UUID, 'in_progress'), task('fan', '9', '9', NIL_UUID, 'cancelled')];
      const lots = { l1: 'A', l2: 'B' };
      expect(packLots(tasks, [], codes, lots)).toEqual([
        { item_id: 'rice', lot_id: 'l1', qty: '5' }, { item_id: 'rice', lot_id: 'l2', qty: '3' }, { item_id: 'fan', lot_id: '', qty: '1' },
      ]);
      // Shipped cartons count as packed, cancelled ones do not.
      const cartons = [carton('RICE', 'B', '3', 'shipped'), carton('RICE', 'A', '2'), carton('FAN', '', '1', 'cancelled')];
      expect(packLots(tasks, cartons, codes, lots)).toEqual([{ item_id: 'rice', lot_id: 'l1', qty: '3' }, { item_id: 'fan', lot_id: '', qty: '1' }]);
    });

    it('gives a carton of a lot without a name to the picked lot that has none', () => {
      const tasks = [task('rice', '5', '5', 'l1'), task('rice', '3', '3', 'gone')];
      expect(packLots(tasks, [carton('RICE', 'OLD', '3')], codes, { l1: 'A' })).toEqual([{ item_id: 'rice', lot_id: 'l1', qty: '5' }]);
    });

    it('never suggests to pack more than the order still needs', () => {
      const lots = [{ item_id: 'fan', lot_id: '', qty: '4' }, { item_id: 'fan', lot_id: 'l1', qty: '4' }];
      expect(packPlan(lots, [{ item_id: 'fan', open: '6', ready: '1' }]).map((l) => [l.qty, l.max])).toEqual([['4', '4'], ['1', '4']]);
      expect(packPlan(lots, [{ item_id: 'fan', open: '4', ready: '4' }]).map((l) => l.qty)).toEqual(['0', '0']);
    });

    it('says which step the order is at', () => {
      const lines = [{ item_id: 'fan', item_name: 'Fan', uom: 'pcs', qty: '4', qty_delivered: '0' }] as unknown as Parameters<typeof shipRows>[0];
      const step = (tasks: WmsTask[], cartons: SlipCarton[]) => shipStep(shipRows(lines, tasks, cartons, codes));
      expect(step([], [])).toBe('Pick');
      expect(step([task('fan', '4', '4')], [])).toBe('Pack');
      expect(step([task('fan', '4', '4')], [carton('FAN', '', '4')])).toBe('Ship');
      expect(shipRows(lines, [task('fan', '3', '1', NIL_UUID, 'in_progress')], [], codes)[0]).toEqual(
        jasmine.objectContaining({ open: '4', toPick: '1', picking: '2', toPack: '1', ready: '0' }),
      );
    });
  });

  it('counts, variances and transfers', () => {
    const count = countBody({ warehouseId: 'w', kind: 'full', scheduled: '', blind: true, freeze: false, tolerancePct: '', abcClass: 'A', notes: '' });
    expect(count).toEqual({ warehouse_id: 'w', kind: 'full', scheduled_date: undefined, blind: true, freeze: undefined, tolerance_pct: undefined, abc_class: undefined, bin_ids: undefined, item_ids: undefined, notes: undefined });
    // A full count takes everything; a part of the stock can be chosen by class, bins or items.
    const form = { warehouseId: 'w', scheduled: '', blind: false, freeze: true, tolerancePct: '5', abcClass: '', notes: '', binIds: ['b1'], itemIds: [] };
    expect(countBody({ ...form, kind: 'full' }).bin_ids).toBeUndefined();
    expect(countBody({ ...form, kind: 'cycle' })).toEqual(jasmine.objectContaining({ freeze: true, tolerance_pct: '5', bin_ids: ['b1'], item_ids: undefined }));
    expect(countVariance({ system_qty: '10', counted_qty: '8.5' })).toBe('-1.5');
    expect(countVariance({ system_qty: null, counted_qty: '8' })).toBe('');
    expect(taskLeft({ qty: '10', qty_done: '12' })).toBe('0');
    expect(taskLeft({ qty: '10', qty_done: '2.5' })).toBe('7.5');
    expect(transferBody('a', 'b', '2026-12-10', ' ', [{ _id: 1, item: item('fan'), qty: '4' }, { _id: 2, item: item('rice'), qty: '' }])).toEqual({
      date: '2026-12-10T00:00:00Z', from_warehouse_id: 'a', to_warehouse_id: 'b', notes: undefined, lines: [{ item_id: 'fan', qty: '4.000000' }],
    });
  });
});

describe('people and payroll helpers', () => {
  const form: EmployeeForm = {
    employeeNo: '', name: ' Sana ', phone: '', email: '', nationalId: '', branchId: null, joinDate: '2026-12-01',
    contractType: 'permanent', payType: 'monthly', weeklyOff: [6, 0], deviceUserId: '',
  };

  it('checks the employee form', () => {
    expect(validateEmployee(form)).toEqual({});
    expect(Object.keys(validateEmployee({ ...form, name: ' ', email: 'not-mail', weeklyOff: [0, 1, 2, 3, 4, 5, 6] }))).toEqual(['name', 'email', 'weekly_off']);
  });

  it('builds a new employee body and keeps unedited ids on update', () => {
    const created = employeeBody(form, null);
    expect(created.name).toBe('Sana');
    expect(created.join_date).toBe('2026-12-01T00:00:00Z');
    expect(created.weekly_off).toEqual([0, 6]);
    expect(created.department_id).toBeUndefined();
    expect(created.version).toBeUndefined();
    const before = { department_id: 'd1', grade_id: NIL_UUID, pay_group_id: 'pg', version: 4 } as unknown as Employee;
    const updated = employeeBody(form, before);
    expect(updated.department_id).toBe('d1');
    expect(updated.grade_id).toBeUndefined();
    expect(updated.pay_group_id).toBe('pg');
    expect(updated.version).toBe(4);
    expect(idOrNone('')).toBeUndefined();
  });

  it('asks for leave with RFC 3339 dates; a half day ends the day it starts', () => {
    expect(leaveBody('e', 't', '2026-12-10', '2026-12-12', true, '')).toEqual({
      employee_id: 'e', leave_type_id: 't', from_date: '2026-12-10T00:00:00Z', to_date: '2026-12-10T00:00:00Z', half_day: true, reason: undefined,
    });
    expect(hoursMinutes(450)).toBe('7h 30m');
    expect(hoursMinutes(60)).toBe('1h');
    expect(hoursMinutes(0)).toBe('');
    expect(clock(null)).toBe('');
  });

  it('offers the run steps in order and groups payslip lines', () => {
    expect(runActions('draft')).toEqual(['compute']);
    expect(runActions('computed')).toEqual(['compute', 'unlock', 'approve']);
    expect(runActions('posted')).toEqual(['pay', 'reverse']);
    expect(runActions('paid')).toEqual([]);
    expect(runBody(` ${ID} `, '2026-11-01', '2026-11-30')).toEqual({ pay_group_id: ID, period_start: '2026-11-01T00:00:00Z', period_end: '2026-11-30T00:00:00Z' });
    const line = (code: string, kind: string) => ({ code, name: code, kind, amount: '1', account_role: '' });
    expect(payslipSections([line('BASIC', 'earning'), line('TAX', 'deduction'), line('HRA', 'earning')]).map((s) => [s.kind, s.lines.length])).toEqual([
      ['earning', 2],
      ['deduction', 1],
    ]);
    const runs = [{ pay_group_id: 'pg', doc_no: 'PR-2' }, { pay_group_id: 'pg', doc_no: 'PR-1' }, { pay_group_id: NIL_UUID, doc_no: 'PR-0' }];
    expect(payGroupOptions([], runs)).toEqual([{ value: 'pg', label: 'Pay group of PR-2' }]);
    expect(payGroupOptions([{ id: 'g1', code: 'MON', name: 'Monthly staff', frequency: 'monthly' }], runs)).toEqual([{ value: 'g1', label: 'Monthly staff (MON) · Monthly' }]);
  });
});

describe('leave, stock, story and report helpers', () => {
  it('lists active leave types with what is left, or the balance types without the list', () => {
    const types = [
      { id: 'al', code: 'AL', name: 'Annual leave', is_paid: true, is_active: true, version: 1 },
      { id: 'old', code: 'OLD', name: 'Old leave', is_paid: true, is_active: false, version: 1 },
    ];
    const balances = [{ leave_type_id: 'al', code: 'AL', year: 2026, opening: '0', accrued: '14', taken: '2.5', encashed: '0', lapsed: '0', balance: '11.500000' }];
    expect(leaveTypeOptions(types, balances)).toEqual([{ value: 'al', label: 'Annual leave (11.5 left)' }]);
    expect(leaveTypeOptions([], balances)).toEqual([{ value: 'al', label: 'AL (11.5 left)' }]);
  });

  it('builds the stock report query and the level badge', () => {
    expect(stockQuery({ q: ' rice ', warehouse_id: null, category_id: 'c', below_reorder: false, show_zero: true })).toEqual({
      q: 'rice', warehouse_id: null, category_id: 'c', below_reorder: null, show_zero: true,
    });
    expect(reorderState({ below_reorder: true, reorder_level: '10' }).label).toBe('Low');
    expect(reorderState({ below_reorder: false, reorder_level: '10' }).label).toBe('OK');
    expect(reorderState({ below_reorder: false, reorder_level: null }).label).toBe('');
    expect(onHandText({ qty: '12.500000', qty_display: '', base_uom_code: 'kg' })).toBe('12.5 kg');
  });

  it('never shows a hidden figure as 0', () => {
    expect(moneyOrDash(null)).toBe('—');
    expect(moneyOrDash('0')).toBe('0.00');
    expect(reportCell('value', null)).toBe('—');
    expect(reportCell('value', '48100.0000')).toBe('48,100.00');
    expect(reportCell('qty', '240.500000')).toBe('240.5');
    expect(reportCell('expiry_date', '2027-01-31T00:00:00Z')).toBe('2027-01-31');
    expect(reportCell('margin_pct', '25.50')).toBe('25.5%');
    expect(reportCell('below_reorder', true)).toBe('Yes');
    expect(reportCell('code', 'RICE-1')).toBe('RICE-1');
  });

  it('turns story totals into tiles from the caller permissions', () => {
    const st = {
      item: { id: 'i', code: 'FAN', name: 'Fan', base_uom_code: 'pcs' },
      bought: [], made: null, used_in: null, sold: [], returned: null, adjusted: null, components_bought: null,
      totals: {
        bought_qty: '10', bought_value: '0', made_qty: '0', made_value: '0', sold_qty: '6', revenue: '21000', cost_of_sales: '0', profit: '0',
        left_qty: '4', left_value: '0', qty_in: '10', qty_out: '6', on_hand: '4', value: '0', avg_cost: '0', cogs: '0',
      },
    } as ItemStory;
    const hidden = storyTiles(st, false, false);
    expect(hidden.find((t) => t.label === 'Cost of sales')?.value).toBe('—');
    expect(hidden.find((t) => t.label === 'Profit')?.value).toBe('—');
    expect(hidden.find((t) => t.label === 'Bought')?.note).toBeUndefined();
    expect(hidden.find((t) => t.label === 'Sales')?.value).toBe('21,000.00');
    const seen = storyTiles({ ...st, totals: { ...st.totals, profit: '-50' } }, true, true);
    expect(seen.find((t) => t.label === 'Profit')).toEqual({ label: 'Profit', value: '-50.00', note: '-0.24% of sales', tone: 'neg' });
    // Scenario 0: profit 2,100 on sales 9,600.
    expect(storyTiles({ ...st, totals: { ...st.totals, revenue: '9600', profit: '2100' } }, true, true).find((t) => t.label === 'Profit')?.note).toBe('21.88% of sales');
    expect(storySections(st)).toEqual([]);
  });

  it('groups the report catalog and picks columns without ids', () => {
    const groups = groupCatalog([
      { id: 'stock.valuation', title: 'Stock valuation', permission: 'p', columns: [] },
      { id: 'sales.by_item', title: 'Sales by item', permission: 'p', columns: [] },
      { id: 'stock.expiry', title: 'Expiry', permission: 'p', columns: [] },
    ]);
    expect(groups.map((g) => [g.label, g.reports.map((r) => r.id)])).toEqual([
      ['Sales', ['sales.by_item']],
      ['Stock', ['stock.expiry', 'stock.valuation']],
    ]);
    expect(reportColumns([{ item_id: 'x', code: 'A', qty: '1' }, { code: 'B', value: null }])).toEqual(['code', 'qty', 'value']);
    expect(csvName('stock.on_hand', '2026-12-10')).toBe('stock-on-hand-2026-12-10.csv');
  });
});
