import { REPORT_PERMISSIONS } from '../auth/report-permissions';

export interface NavItem {
  label: string;
  route: string;
  /** Permission needed to see the entry; with a list, any one of them. Omitted = everyone. */
  permission?: string | string[];
  /** Heading the entry sits under inside its module's menu. */
  sub?: string;
  /**
   * Industry templates the screen is made for. A company of another trade does not see it in the menu;
   * it is still on the module's overview page and in search. Omitted = every trade.
   */
  trades?: string[];
  /** Extra words the command palette matches on. */
  keywords?: string;
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

/** Sidebar and command-palette entries, grouped by module. */
export const NAV: NavGroup[] = [
  {
    label: 'Home',
    items: [
      { label: 'Dashboard', route: '/home', keywords: 'owner overview profit' },
    ],
  },
  {
    label: 'Sell',
    items: [
      { label: 'Point of Sale', route: '/pos', sub: 'Everyday', permission: ['pos.sale.create', 'pos.shift.open'], keywords: 'register till cashier shift barcode' },
      { label: 'Quick Sale', route: '/sales/quick', sub: 'Everyday', permission: 'sales.quick_sale.post', keywords: 'invoice sell bill' },
      { label: 'Invoices', route: '/sales/invoices', sub: 'Everyday', permission: 'sales.invoice.view', keywords: 'sales bills receipts history cancel' },
      { label: 'Returns', route: '/sales/returns', sub: 'Everyday', permission: ['sales.return.view', 'sales.return.post'], keywords: 'return refund credit note sale back' },
      { label: 'Customers', route: '/parties/customers', sub: 'Everyday', permission: 'core.party.view', keywords: 'khata udhaar credit' },
      { label: 'Quotations', route: '/sales/quotations', sub: 'Orders', permission: 'sales.quotation.view', keywords: 'quote estimate offer price proposal' },
      { label: 'Sales Orders', route: '/sales/orders', sub: 'Orders', permission: 'sales.order.view', keywords: 'so order reserve backorder' },
      { label: 'Deliveries', route: '/sales/deliveries', sub: 'Orders', permission: 'sales.delivery.view', keywords: 'dispatch delivery note challan send' },
      { label: 'Pre-orders', route: '/sales/preorders', sub: 'Orders', trades: ['bakery', 'restaurant'], permission: 'sales.preorder.view', keywords: 'bakery cake custom order advance deposit pickup birthday booking' },
      { label: 'On Approval', route: '/sales/approval', sub: 'Orders', trades: ['apparel', 'electronics', 'retail', 'wholesale'], permission: ['sales.approval_note.view', 'sales.approval_note.post'], keywords: 'approval trial take home decide return keep' },
      { label: 'Recurring Invoices', route: '/sales/recurring', sub: 'Orders', trades: ['services', 'construction', 'wholesale', 'electronics'], permission: 'sales.invoice.view', keywords: 'repeat retainer subscription monthly support rent contract standing automatic' },
      { label: 'Receive Payment', route: '/credit/receive', sub: 'Collections', permission: 'acct.receipt.post', keywords: 'khata collect' },
      { label: 'Due List', route: '/credit/due', sub: 'Collections', permission: 'reports.credit.view', keywords: 'aging overdue recovery follow up reminder late fee installment' },
      { label: 'Cash Lent', route: '/credit/loans', sub: 'Collections', permission: ['sales.loan.view', 'sales.loan.post'], keywords: 'lend cash loan advance borrow qarz installment repayment' },
      { label: 'Routes and Targets', route: '/sales/routes', sub: 'Sales team', trades: ['wholesale', 'fmcg'], permission: 'sales.route.view', keywords: 'route van beat distribution order booker salesman target monthly visit shops' },
      { label: 'Commissions', route: '/sales/commissions', sub: 'Sales team', permission: 'sales.commission.view', keywords: 'salesperson incentive commission rule' },
    ],
  },
  {
    label: 'Restaurant',
    items: [
      { label: 'Kitchen Display', route: '/kds', sub: 'Service', permission: ['pos.kitchen.view', 'pos.kitchen.prepare'], keywords: 'kitchen display kds chef cook ticket kot bar grill' },
      { label: 'Order Flow', route: '/settings/order-flow', sub: 'Service', permission: 'pos.kitchen.setup', keywords: 'restaurant accept reject order automatic manual role reason preparation time' },
      { label: 'Foodpanda', route: '/settings/foodpanda', sub: 'Service', permission: 'pos.foodpanda.manage', keywords: 'restaurant foodpanda online order delivery platform outlet commission payout remote id' },
      { label: 'Tables', route: '/settings/tables', sub: 'Service', permission: 'pos.table.manage', keywords: 'restaurant dining table kitchen service charge waiter' },
      { label: 'Delivery', route: '/settings/delivery', sub: 'Service', permission: 'pos.delivery.setup', keywords: 'restaurant delivery area zone charge rider cash on delivery' },
      { label: 'Menu Choices', route: '/settings/menu-choices', sub: 'Menu', permission: 'pos.menu.manage', keywords: 'restaurant modifier variation size topping add-on extra choice option menu' },
      { label: 'Deals', route: '/settings/deals', sub: 'Menu', permission: 'pos.menu.manage', keywords: 'restaurant deal combo meal bundle offer lunch happy hour' },
      { label: 'Kitchens', route: '/settings/kitchens', sub: 'Menu', permission: 'pos.kitchen.setup', keywords: 'restaurant kitchen station bar grill routing printer kds' },
    ],
  },
  {
    label: 'Pricing',
    items: [
      { label: 'Price Lists', route: '/inventory/price-lists', sub: 'Prices', permission: 'inventory.price_list.view', keywords: 'price list wholesale retail trade dealer quantity break tier special price customer' },
      { label: 'Customer Groups', route: '/settings/customer-groups', sub: 'Prices', permission: 'core.customer.view', keywords: 'retailer wholesaler distributor dealer group scheme trade price' },
      { label: 'Markdowns', route: '/inventory/markdowns', sub: 'Prices', trades: ['apparel', 'retail'], permission: 'inventory.markdown.view', keywords: 'apparel clearance sale season end price cut reduce discount collection' },
      { label: 'Promotions', route: '/settings/promotions', sub: 'Offers', permission: 'inventory.promotion.view', keywords: 'shop supermarket offer sale bogo buy one get one mix and match happy hour discount' },
      { label: 'Coupons', route: '/settings/coupons', sub: 'Offers', permission: 'pos.coupon.manage', keywords: 'restaurant shop coupon voucher promo code discount offer' },
      { label: 'Loyalty and Gift Cards', route: '/settings/loyalty', sub: 'Offers', permission: 'pos.stored_value.manage', keywords: 'points reward member gift card voucher block lost card' },
    ],
  },
  {
    label: 'Buy',
    items: [
      { label: 'Quick Purchase', route: '/purchase/quick', sub: 'Everyday', permission: 'purchase.quick_purchase.create', keywords: 'buy vendor bill' },
      { label: 'Vendor Bills', route: '/purchase/bills', sub: 'Everyday', permission: 'purchase.bill.view', keywords: 'invoice supplier match' },
      { label: 'Purchase Returns', route: '/purchase/returns', sub: 'Everyday', permission: 'purchase.return.view', keywords: 'debit note return vendor send back' },
      { label: 'Vendors', route: '/parties/vendors', sub: 'Everyday', permission: 'core.party.view', keywords: 'supplier' },
      { label: 'Reorder Suggestions', route: '/purchase/reorder', sub: 'Ordering', permission: 'purchase.order.create', keywords: 'low stock reorder level minimum running out what to buy replenish' },
      { label: 'Requisitions', route: '/purchase/requisitions', sub: 'Ordering', permission: 'purchase.requisition.view', keywords: 'request indent need approval' },
      { label: 'Price Requests', route: '/purchase/rfqs', sub: 'Ordering', permission: 'purchase.rfq.view', keywords: 'rfq quotation quote compare vendor price tender' },
      { label: 'Purchase Orders', route: '/purchase/orders', sub: 'Ordering', permission: 'purchase.order.view', keywords: 'po order approve receive grn' },
      { label: 'Goods Receipts', route: '/purchase/grns', sub: 'Ordering', permission: 'purchase.grn.view', keywords: 'grn receive received goods delivery to be billed' },
      { label: 'Pay Vendor', route: '/purchase/pay', sub: 'Payments', permission: 'acct.payment.create', keywords: 'payment supplier' },
      { label: 'Payables', route: '/purchase/payables', sub: 'Payments', permission: 'purchase.bill.view', keywords: 'owe due aging' },
    ],
  },
  {
    label: 'Stock',
    items: [
      { label: 'Items', route: '/items', sub: 'Products', permission: 'inventory.item.view', keywords: 'products' },
      { label: 'Categories and Brands', route: '/items/setup', sub: 'Products', permission: 'inventory.category.view', keywords: 'category brand attribute size colour scale barcode group setup' },
      { label: 'Stock on Hand', route: '/inventory/stock', sub: 'Products', permission: 'reports.inventory.view', keywords: 'balance valuation' },
      { label: 'Shelf Labels', route: '/inventory/shelf-labels', sub: 'Products', trades: ['retail', 'pharmacy', 'apparel', 'electronics', 'bakery', 'fmcg', 'wholesale'], permission: 'inventory.item.view', keywords: 'label barcode print price tag shelf' },
      { label: 'Transfers', route: '/warehouse/transfers', sub: 'Movements', permission: 'inventory.transfer.view', keywords: 'move warehouse' },
      { label: 'Stock Count', route: '/inventory/count', sub: 'Movements', permission: 'inventory.adjustment.create', keywords: 'count stocktake cycle physical section shelf shrinkage found missing' },
      { label: 'Stock Adjustments', route: '/inventory/adjustments', sub: 'Movements', permission: 'inventory.adjustment.view', keywords: 'correct correction adjust approve draft post found missing' },
      { label: 'Write Off', route: '/inventory/write-off', sub: 'Movements', permission: 'inventory.adjustment.write_off', keywords: 'loss damage damaged expired expiry theft missing waste' },
      { label: 'Opening Stock', route: '/inventory/opening-stock', sub: 'Movements', permission: 'inventory.opening.post', keywords: 'opening stock start initial balance first day existing shelves' },
      { label: 'Expiring', route: '/inventory/expiring', sub: 'Tracking', trades: ['pharmacy', 'bakery', 'fmcg', 'process_manufacturing', 'retail', 'restaurant', 'manufacturing', 'wholesale'], permission: 'reports.inventory.view', keywords: 'expiry expired batch lot near date pharmacy medicine fefo' },
      { label: 'Serial numbers', route: '/inventory/serials', sub: 'Tracking', trades: ['electronics', 'manufacturing'], permission: 'inventory.item.view', keywords: 'imei serial phone mobile warranty electronics claim' },
      { label: 'Warranty Claims', route: '/inventory/warranty-claims', sub: 'Tracking', trades: ['electronics'], permission: 'inventory.warranty.view', keywords: 'repair rma warranty claim imei phone electronics service ticket vendor' },
      { label: 'Day-end Waste', route: '/inventory/day-end', sub: 'Tracking', trades: ['bakery', 'restaurant'], permission: 'inventory.adjustment.view', keywords: 'bakery stale waste closing shelf life bin unsold bread' },
    ],
  },
  {
    label: 'Warehouse',
    items: [
      { label: 'Receiving', route: '/warehouse/receiving', sub: 'Inbound', permission: 'wms.asn.view', keywords: 'asn dock inbound' },
      { label: 'Gate', route: '/warehouse/gate', sub: 'Inbound', permission: 'wms.gate_entry.create', keywords: 'vehicle truck driver gate pass in out' },
      { label: 'Quality Check', route: '/warehouse/qc', sub: 'Inbound', permission: 'wms.qc.decide', keywords: 'qc inspection accept reject quarantine quality' },
      { label: 'Putaway', route: '/warehouse/putaway', sub: 'Inbound', permission: 'wms.task.create', keywords: 'bin store' },
      { label: 'Shipping', route: '/warehouse/shipping', sub: 'Outbound', permission: 'wms.shipment.view', keywords: 'pick pack ship wave' },
      { label: 'Kits', route: '/warehouse/kits', sub: 'Floor', permission: 'wms.task.create', keywords: 'kit kitting pick parts bundle' },
      { label: 'Tasks', route: '/warehouse/tasks', sub: 'Floor', permission: 'wms.task.view', keywords: 'putaway pick handheld' },
      { label: 'Stock Counts', route: '/warehouse/counts', sub: 'Floor', permission: 'wms.count.view', keywords: 'cycle count stock take' },
      { label: 'Handheld Scanner', route: '/m', sub: 'Floor', permission: 'wms.task.view', keywords: 'mobile scanner barcode handheld pick putaway lookup' },
      { label: 'Locations', route: '/warehouse/locations', sub: 'Setup', permission: 'wms.bin.view', keywords: 'bins racks shelves putaway rules refill replenishment min max' },
    ],
  },
  {
    label: 'Make',
    items: [
      { label: 'Assembly', route: '/make/assembly', sub: 'Quick making', permission: 'mfg.assembly.create', keywords: 'kit pack gift set recipe' },
      { label: 'Unpack', route: '/make/unpack', sub: 'Quick making', permission: 'mfg.assembly.create', keywords: 'open kit gift set parts dismantle disassemble' },
      { label: 'Disassemble', route: '/make/disassemble', sub: 'Quick making', permission: 'mfg.assembly.create', keywords: 'take apart finished product parts back dismantle salvage' },
      { label: 'Break Bulk', route: '/make/break-bulk', sub: 'Quick making', permission: 'mfg.assembly.create', keywords: 'sort grade waste yield' },
      { label: 'Mix', route: '/make/mix', sub: 'Quick making', permission: 'mfg.assembly.create', keywords: 'blend combine bulk' },
      { label: 'Repack', route: '/make/repack', sub: 'Quick making', permission: 'mfg.assembly.create', keywords: 'pack packet portion bulk' },
      { label: 'Bake Plan', route: '/make/bake', sub: 'Quick making', trades: ['bakery'], permission: 'mfg.assembly.view', keywords: 'bakery bake production plan par fresh bread cake recipe daily' },
      { label: 'Work Orders', route: '/make/work-orders', sub: 'Production', permission: 'mfg.work_order.view', keywords: 'production manufacturing wip' },
      { label: 'Batches', route: '/make/batches', sub: 'Production', trades: ['process_manufacturing', 'bakery'], permission: 'mfg.assembly.create', keywords: 'process formula batch yield by-product co-product strength potency chemical food paint' },
      { label: 'Planning (MRP)', route: '/make/mrp', sub: 'Production', permission: 'mfg.mrp.view', keywords: 'mrp material requirements plan shortage suggest make buy schedule' },
      { label: 'Subcontracting', route: '/make/subcontracting', sub: 'Production', permission: 'mfg.subcontract.view', keywords: 'job work outside vendor processing polish paint stitch fabricator' },
      { label: 'Production History', route: '/make/history', sub: 'Costs and tracing', permission: 'mfg.assembly.view', keywords: 'transformations made log cancel undo assembly mix batch' },
      { label: 'Costing Card', route: '/make/costing', sub: 'Costs and tracing', permission: 'mfg.costing.view', keywords: 'recipe cost margin' },
      { label: 'Lot Trace', route: '/make/trace', sub: 'Costs and tracing', permission: 'mfg.assembly.view', keywords: 'batch recall traceability' },
      { label: 'Recipes', route: '/make/recipes', sub: 'Setup', permission: 'mfg.bom.view', keywords: 'bom bill of materials recipe formula ingredients components version' },
      { label: 'Work Centers', route: '/make/work-centers', sub: 'Setup', permission: 'mfg.work_center.view', keywords: 'machine station bench capacity rate hour oee' },
      { label: 'Routings', route: '/make/routings', sub: 'Setup', permission: 'mfg.routing.view', keywords: 'operations steps process sequence minutes setup' },
    ],
  },
  {
    label: 'Projects',
    items: [
      { label: 'Projects', route: '/projects', permission: 'projects.project.view', keywords: 'job site construction contract boq budget retention subcontractor timesheet progress bill' },
      { label: 'Project Entries', route: '/projects/entries', permission: 'projects.entry.view', keywords: 'site costs timesheets subcontractor bills progress bills' },
    ],
  },
  {
    label: 'Accounts',
    items: [
      { label: 'Expenses', route: '/accounts/expenses', sub: 'Money', permission: ['acct.expense.view', 'acct.expense.create'], keywords: 'rent electricity bill fuel spend kharcha voucher' },
      { label: 'Bank and Cash', route: '/accounts/bank', sub: 'Money', permission: 'acct.bank_account.view', keywords: 'bank cash book register reconciliation statement wallet' },
      { label: 'Cheques', route: '/accounts/cheques', sub: 'Money', permission: 'acct.cheque.view', keywords: 'cheque check pdc post dated bounce deposit' },
      { label: 'Journal Entries', route: '/accounts/journals', sub: 'Books', permission: 'acct.journal.view', keywords: 'journal voucher jv entry opening balances' },
      { label: 'Financial Statements', route: '/accounts/statements', sub: 'Books', permission: 'reports.acct.view', keywords: 'trial balance profit loss balance sheet ledger cash book' },
      { label: 'Balances by Age', route: '/accounts/aging', sub: 'Books', permission: ['reports.acct.view', 'reports.credit.view'], keywords: 'aging ageing receivables payables overdue who owes due' },
      { label: 'Tax', route: '/accounts/tax', sub: 'Books', permission: 'acct.tax.view', keywords: 'gst sales tax fbr further tax withholding exempt zero rated return' },
      { label: 'Asset Register', route: '/accounts/assets', sub: 'Fixed assets', permission: 'acct.fixed_asset.view', keywords: 'fixed assets equipment vehicle machine furniture building property plant dispose sell scrap' },
      { label: 'Depreciation', route: '/accounts/assets/depreciation', sub: 'Fixed assets', permission: 'acct.fixed_asset.view', keywords: 'fixed assets wear month run straight line reducing balance' },
      { label: 'Asset Categories', route: '/accounts/assets/categories', sub: 'Fixed assets', permission: 'acct.fixed_asset.view', keywords: 'fixed assets kinds life rate method depreciation setup' },
      { label: 'Chart of Accounts', route: '/accounts/chart', sub: 'Setup', permission: 'acct.account.view', keywords: 'accounts coa ledger heads' },
      { label: 'Posting Accounts', route: '/accounts/posting-accounts', sub: 'Setup', permission: 'acct.account.view', keywords: 'account roles mapping default ledger which account' },
      { label: 'Periods and Year End', route: '/accounts/periods', sub: 'Setup', permission: 'core.fiscal_period.view', keywords: 'close month lock year end closing fiscal' },
    ],
  },
  {
    label: 'People',
    items: [
      { label: 'Attendance', route: '/people/attendance', sub: 'Everyday', permission: 'hr.attendance.view', keywords: 'punch late overtime' },
      { label: 'Punch Review', route: '/people/attendance/review', sub: 'Everyday', permission: ['hr.attendance.approve', 'hr.attendance.create'], keywords: 'biometric fingerprint import device approve' },
      { label: 'Leave', route: '/people/leave', sub: 'Everyday', permission: 'hr.leave_request.view', keywords: 'holiday vacation' },
      { label: 'Roster', route: '/people/roster', sub: 'Everyday', permission: ['hr.roster.view', 'hr.roster.edit'], keywords: 'shift schedule rota week plan' },
      { label: 'Employees', route: '/people/employees', sub: 'Setup', permission: 'hr.employee.view', keywords: 'staff hr' },
      { label: 'HR Setup', route: '/people/setup', sub: 'Setup', permission: ['hr.department.view', 'hr.shift.view'], keywords: 'department designation grade shift leave type holiday' },
    ],
  },
  {
    label: 'Payroll',
    items: [
      { label: 'Payroll Runs', route: '/payroll/runs', sub: 'Pay', permission: 'payroll.run.view', keywords: 'salary payslip final settlement' },
      { label: 'Monthly Inputs', route: '/payroll/inputs', sub: 'Pay', permission: 'payroll.run.edit', keywords: 'bonus deduction piece rate encash leave' },
      { label: 'Loans and Advances', route: '/payroll/loans', sub: 'Pay', permission: 'payroll.loan.view', keywords: 'staff loan advance installment' },
      { label: 'Salaries', route: '/payroll/salaries', sub: 'Setup', permission: ['payroll.salary.view', 'payroll.salary.create', 'payroll.salary.approve'], keywords: 'increment revision pay raise' },
      { label: 'Payroll Setup', route: '/payroll/setup', sub: 'Setup', permission: ['payroll.component.view', 'payroll.structure.view'], keywords: 'component structure pay group income tax slab eobi' },
    ],
  },
  {
    label: 'Reports',
    items: [
      { label: 'Reports', route: '/reports', permission: [...REPORT_PERMISSIONS], keywords: 'csv export sales purchases stock valuation expiry' },
      { label: 'Scheduled Reports', route: '/reports/schedules', permission: 'reports.schedule', keywords: 'automatic daily weekly monthly email csv run output' },
      { label: 'Group Reports', route: '/reports/companies', permission: 'reports.consolidated.view', keywords: 'consolidated several companies group total compare' },
    ],
  },
  {
    label: 'Settings',
    items: [
      { label: 'Companies', route: '/settings/companies', sub: 'Business', permission: ['core.company.view', 'core.company.create'], keywords: 'business legal tax currency fiscal year' },
      { label: 'Branches', route: '/settings/branches', sub: 'Business', permission: 'core.branch.view', keywords: 'shop outlet location store' },
      { label: 'Warehouses', route: '/settings/warehouses', sub: 'Business', permission: 'core.warehouse.view', keywords: 'godown store location bins' },
      { label: 'Modules', route: '/settings/modules', sub: 'Business', permission: 'core.settings.manage', keywords: 'switch on off features pos restaurant manufacturing hr payroll plan' },
      { label: 'Payment Terms', route: '/settings/payment-terms', sub: 'Business', permission: 'core.party.edit', keywords: 'credit days net 30 due' },
      { label: 'Users', route: '/settings/users', sub: 'Users and access', permission: 'core.user.view', keywords: 'staff login sign in password role access two-factor pin' },
      { label: 'Roles & Permissions', route: '/settings/roles', sub: 'Users and access', permission: 'core.role.view', keywords: 'access menu sidebar what each role sees' },
      { label: 'Sign-in Security', route: '/settings/sign-in-security', sub: 'Users and access', permission: 'core.settings.manage', keywords: 'two-factor mfa 2fa authenticator policy' },
      { label: 'Audit Log', route: '/settings/audit-log', sub: 'Users and access', permission: 'audit.log.view', keywords: 'history who changed trail log' },
      { label: 'POS Registers', route: '/settings/pos-registers', sub: 'Registers', permission: 'pos.register.manage', keywords: 'till terminal counter cashier receipt printer' },
      { label: 'Offline Receipts', route: '/settings/offline-receipts', sub: 'Registers', permission: ['pos.override.grant', 'pos.shift.view'], keywords: 'sync conflict review offline till held failed receipt' },
      { label: 'Fiscal Devices', route: '/settings/fiscal', sub: 'Registers', permission: 'pos.fiscal.manage', keywords: 'fbr zatca tax authority fiscal invoice number qr pos id integration receipt report' },
      { label: 'Print Layouts', route: '/settings/print-layouts', sub: 'Customise', permission: 'core.template.edit', keywords: 'print template invoice receipt layout design logo' },
      { label: 'Extra Fields', route: '/settings/extra-fields', sub: 'Customise', permission: 'core.custom_field.edit', keywords: 'custom fields own fields attributes' },
      { label: 'Notification Rules', route: '/settings/notification-rules', sub: 'Customise', permission: 'core.notification_rule.edit', keywords: 'alerts tell email low stock credit limit bell' },
      { label: 'Import', route: '/settings/import', sub: 'Data and integrations', permission: 'core.import.create', keywords: 'csv excel spreadsheet upload bring in items customers opening stock' },
      { label: 'API Keys', route: '/settings/api-keys', sub: 'Data and integrations', permission: 'core.api_key.view', keywords: 'integration token connect program developer' },
      { label: 'Webhooks', route: '/settings/webhooks', sub: 'Data and integrations', permission: 'core.webhook.view', keywords: 'integration notify program callback developer' },
      { label: 'Background Jobs', route: '/settings/background-jobs', sub: 'Data and integrations', permission: 'core.job_run.view', keywords: 'job scheduler nightly cron failed worker' },
    ],
  },
];

/** Camel-case id of a label: "Stock on Hand" → "stockOnHand". */
function camel(label: string): string {
  return label
    .replace(/[^A-Za-z0-9 ]/g, '')
    .split(/\s+/)
    .filter(Boolean)
    .map((w, i) => (i === 0 ? w.toLowerCase() : w[0].toUpperCase() + w.slice(1).toLowerCase()))
    .join('');
}

/** Translation key of an entry (public/i18n/<lang>.json `nav.item`). */
export function navItemKey(i: Pick<NavItem, 'label'>): string {
  return `nav.item.${camel(i.label)}`;
}

/** Translation key of a group (`nav.group`). */
export function navGroupKey(g: Pick<NavGroup, 'label'>): string {
  return `nav.group.${camel(g.label)}`;
}

/** Translation key of a heading inside a module (`nav.sub`). */
export function navSubKey(sub: string): string {
  return `nav.sub.${camel(sub)}`;
}

/** URL id of a module's overview page (/menu/<id>). */
export function navSlug(g: Pick<NavGroup, 'label'>): string {
  return camel(g.label);
}

/** True when the menu shows the entry to a company of this trade. A company without a template sees everything. */
export function navForTrade(i: Pick<NavItem, 'trades'>, industry: string): boolean {
  return !i.trades || !industry || i.trades.includes(industry);
}

export interface NavSub {
  sub: string;
  items: NavItem[];
}

/** Entries under their headings, in menu order. */
export function bySub(items: NavItem[]): NavSub[] {
  const out: NavSub[] = [];
  for (const i of items) {
    const sub = i.sub ?? '';
    const found = out.find((s) => s.sub === sub);
    if (found) found.items.push(i);
    else out.push({ sub, items: [i] });
  }
  return out;
}

/** True when the entry is open to the user. */
export function navAllowed(i: Pick<NavItem, 'permission'>, can: (permission: string) => boolean): boolean {
  if (!i.permission) return true;
  return Array.isArray(i.permission) ? i.permission.some((p) => can(p)) : can(i.permission);
}

/** Flat list of entries the user may see. */
export function visibleNav(can: (permission: string) => boolean): NavGroup[] {
  return NAV.map((g) => ({ ...g, items: g.items.filter((i) => navAllowed(i, can)) })).filter(
    (g) => g.items.length > 0,
  );
}
