import { REPORT_PERMISSIONS } from '../auth/report-permissions';

export interface NavItem {
  label: string;
  route: string;
  icon: string;
  /** Permission needed to see the entry; with a list, any one of them. Omitted = everyone. */
  permission?: string | string[];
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
    items: [{ label: 'Dashboard', route: '/home', icon: '🏠', keywords: 'owner overview profit' }],
  },
  {
    label: 'Sell',
    items: [
      { label: 'Point of Sale', route: '/pos', icon: '🏪', permission: ['pos.sale.create', 'pos.shift.open'], keywords: 'register till cashier shift barcode' },
      { label: 'Quick Sale', route: '/sales/quick', icon: '🧾', permission: 'sales.quick_sale.post', keywords: 'invoice sell bill' },
      { label: 'Receive Payment', route: '/credit/receive', icon: '💵', permission: 'acct.receipt.post', keywords: 'khata collect' },
      { label: 'Customers', route: '/parties/customers', icon: '👥', permission: 'core.party.view', keywords: 'khata udhaar credit' },
    ],
  },
  {
    label: 'Buy',
    items: [
      { label: 'Quick Purchase', route: '/purchase/quick', icon: '🛒', permission: 'purchase.quick_purchase.create', keywords: 'buy vendor bill' },
      { label: 'Purchase Orders', route: '/purchase/orders', icon: '📝', permission: 'purchase.order.view', keywords: 'po order approve receive grn' },
      { label: 'Vendor Bills', route: '/purchase/bills', icon: '📑', permission: 'purchase.bill.view', keywords: 'invoice supplier match' },
      { label: 'Pay Vendor', route: '/purchase/pay', icon: '💸', permission: 'acct.payment.create', keywords: 'payment supplier' },
      { label: 'Payables', route: '/purchase/payables', icon: '📉', permission: 'purchase.bill.view', keywords: 'owe due aging' },
      { label: 'Vendors', route: '/parties/vendors', icon: '🏭', permission: 'core.party.view', keywords: 'supplier' },
    ],
  },
  {
    label: 'Make',
    items: [
      { label: 'Assembly', route: '/make/assembly', icon: '🧩', permission: 'mfg.assembly.create', keywords: 'kit pack gift set recipe' },
      { label: 'Break Bulk', route: '/make/break-bulk', icon: '⚖️', permission: 'mfg.assembly.create', keywords: 'sort grade waste yield' },
      { label: 'Work Orders', route: '/make/work-orders', icon: '🏗️', permission: 'mfg.work_order.view', keywords: 'production manufacturing wip' },
      { label: 'Costing Card', route: '/make/costing', icon: '🧮', permission: 'mfg.costing.view', keywords: 'recipe cost margin' },
      { label: 'Lot Trace', route: '/make/trace', icon: '🔎', permission: 'mfg.assembly.view', keywords: 'batch recall traceability' },
    ],
  },
  {
    label: 'Stock',
    items: [
      { label: 'Items', route: '/items', icon: '📦', permission: 'inventory.item.view', keywords: 'products' },
      { label: 'Stock on Hand', route: '/inventory/stock', icon: '📊', permission: 'reports.inventory.view', keywords: 'balance valuation' },
      // Stock moves between warehouses with or without the WMS module, so it is not under Warehouse.
      { label: 'Transfers', route: '/warehouse/transfers', icon: '🔁', permission: 'inventory.transfer.view', keywords: 'move warehouse' },
    ],
  },
  {
    label: 'Warehouse',
    items: [
      { label: 'Tasks', route: '/warehouse/tasks', icon: '📋', permission: 'wms.task.view', keywords: 'putaway pick handheld' },
      { label: 'Receiving', route: '/warehouse/receiving', icon: '🚚', permission: 'wms.asn.view', keywords: 'asn dock inbound' },
      { label: 'Putaway', route: '/warehouse/putaway', icon: '📥', permission: 'wms.task.create', keywords: 'bin store' },
      { label: 'Shipping', route: '/warehouse/shipping', icon: '📤', permission: 'wms.shipment.view', keywords: 'pick pack ship wave' },
      { label: 'Stock Counts', route: '/warehouse/counts', icon: '🔢', permission: 'wms.count.view', keywords: 'cycle count stock take' },
      { label: 'Handheld Scanner', route: '/m', icon: '📱', permission: 'wms.task.view', keywords: 'mobile scanner barcode handheld pick putaway lookup' },
    ],
  },
  {
    label: 'People',
    items: [
      { label: 'Employees', route: '/people/employees', icon: '🧑‍💼', permission: 'hr.employee.view', keywords: 'staff hr' },
      { label: 'Attendance', route: '/people/attendance', icon: '🕘', permission: 'hr.attendance.view', keywords: 'punch late overtime' },
      { label: 'Leave', route: '/people/leave', icon: '🌴', permission: 'hr.leave_request.view', keywords: 'holiday vacation' },
      { label: 'Roster', route: '/people/roster', icon: '🗓️', permission: ['hr.roster.view', 'hr.roster.edit'], keywords: 'shift schedule rota week plan' },
    ],
  },
  {
    label: 'Payroll',
    items: [{ label: 'Payroll Runs', route: '/payroll/runs', icon: '💰', permission: 'payroll.run.view', keywords: 'salary payslip' }],
  },
  {
    label: 'Reports',
    items: [{ label: 'Reports', route: '/reports', icon: '📈', permission: [...REPORT_PERMISSIONS], keywords: 'csv export sales purchases stock valuation expiry' }],
  },
  {
    label: 'Settings',
    items: [
      { label: 'Companies', route: '/settings/companies', icon: '🏢', permission: ['core.company.view', 'core.company.create'], keywords: 'business legal tax currency fiscal year' },
      { label: 'Branches', route: '/settings/branches', icon: '🏬', permission: 'core.branch.view', keywords: 'shop outlet location store' },
      { label: 'Warehouses', route: '/settings/warehouses', icon: '🏚️', permission: 'core.warehouse.view', keywords: 'godown store location bins' },
      { label: 'Users', route: '/settings/users', icon: '👤', permission: 'core.user.view', keywords: 'staff login sign in password role access two-factor pin' },
      { label: 'POS Registers', route: '/settings/pos-registers', icon: '🖥️', permission: 'pos.register.manage', keywords: 'till terminal counter cashier receipt printer' },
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
