export interface NavItem {
  label: string;
  route: string;
  icon: string;
  /** Permission needed to see the entry. Omitted = everyone. */
  permission?: string;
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
      { label: 'Quick Sale', route: '/sales/quick', icon: '🧾', permission: 'sales.quick_sale.create', keywords: 'invoice sell bill' },
      { label: 'Receive Payment', route: '/credit/receive', icon: '💵', permission: 'acct.receipt.create', keywords: 'khata collect' },
      { label: 'Customers', route: '/parties/customers', icon: '👥', permission: 'core.party.view', keywords: 'khata udhaar credit' },
    ],
  },
  {
    label: 'Buy',
    items: [
      { label: 'Quick Purchase', route: '/purchase/quick', icon: '🛒', permission: 'purchase.bill.create', keywords: 'buy vendor bill' },
      { label: 'Vendors', route: '/parties/vendors', icon: '🏭', permission: 'core.party.view', keywords: 'supplier' },
    ],
  },
  {
    label: 'Make',
    items: [
      { label: 'Assembly', route: '/make/assembly', icon: '🧩', permission: 'mfg.assembly.create', keywords: 'kit pack gift set recipe' },
      { label: 'Break Bulk', route: '/make/break-bulk', icon: '⚖️', permission: 'mfg.assembly.create', keywords: 'sort grade waste yield' },
    ],
  },
  {
    label: 'Stock',
    items: [
      { label: 'Items', route: '/items', icon: '📦', permission: 'inventory.item.view', keywords: 'products' },
      { label: 'Stock on Hand', route: '/inventory/stock', icon: '📊', permission: 'inventory.stock.view', keywords: 'balance valuation' },
    ],
  },
];

/** Flat list of entries the user may see. */
export function visibleNav(can: (permission: string) => boolean): NavGroup[] {
  return NAV.map((g) => ({ ...g, items: g.items.filter((i) => !i.permission || can(i.permission)) })).filter(
    (g) => g.items.length > 0,
  );
}
