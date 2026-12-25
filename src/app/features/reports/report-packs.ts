import { ReportInfo } from './reports.api';

/**
 * The reports each kind of business opens first (phase T), by industry template code. Shown first on the
 * Reports screen and as links on the dashboard. Only reports the person may open are shown.
 */
export const REPORT_PACKS: Record<string, string[]> = {
  retail: ['pos.daily_summary', 'sales.by_category', 'inventory.abc', 'stock.slow', 'inventory.shrinkage', 'pos.promotions', 'pos.cashier_performance', 'stock.reorder'],
  restaurant: ['pos.daily_summary', 'pos.order_types', 'pos.tables', 'pos.food_cost', 'profit.by_product', 'stock.movement', 'profit.loss', 'inventory.shrinkage', 'pos.kitchen_times', 'pos.modifier_sales', 'pos.riders', 'pos.void_discount_audit'],
  pharmacy: ['stock.expiry', 'pharmacy.controlled_register', 'inventory.lot_trace', 'stock.reorder', 'pos.daily_summary', 'profit.by_product', 'stock.slow'],
  wholesale: ['acct.ar_aging', 'sales.salesman_performance', 'sales.route_sales', 'sales.targets', 'credit.due_overdue', 'profit.by_customer', 'sales.van_stock', 'stock.reorder'],
  fmcg: ['sales.primary_secondary', 'sales.schemes', 'sales.van_stock', 'sales.salesman_performance', 'sales.route_sales', 'acct.ar_aging', 'stock.expiry'],
  apparel: ['inventory.sell_through', 'sales.by_category', 'stock.slow', 'inventory.abc', 'pos.daily_summary', 'profit.by_product'],
  electronics: ['inventory.serial_history', 'profit.by_product', 'credit.installments', 'stock.on_hand', 'pos.daily_summary', 'purchase.vendor_performance'],
  bakery: ['mfg.bake_waste', 'stock.expiry', 'pos.daily_summary', 'pos.hourly_heatmap', 'mfg.consumption_vs_bom', 'profit.by_product'],
  manufacturing: ['mfg.wo_status', 'mfg.wip', 'mfg.yield', 'mfg.cost_vs_standard', 'mfg.machine_load', 'mfg.mrp_shortage', 'mfg.scrap', 'mfg.consumption_vs_bom'],
  process_manufacturing: ['mfg.batch_yield', 'mfg.cost_vs_standard', 'mfg.wip', 'inventory.lot_trace', 'mfg.consumption_vs_bom', 'stock.expiry', 'mfg.scrap'],
  construction: ['projects.profit', 'projects.budget', 'purchase.pending_bills', 'acct.ap_aging', 'purchases.by_vendor', 'purchase.po_status'],
  services: ['projects.utilisation', 'projects.profit', 'acct.ar_aging', 'sales.by_customer', 'credit.due_overdue', 'profit.by_customer'],
};

/** The pack of a template, in pack order, limited to the reports in the person's catalog. */
export function packFor(industry: string, catalog: ReportInfo[]): ReportInfo[] {
  const byId = new Map(catalog.map((r) => [r.id, r]));
  return (REPORT_PACKS[industry] ?? []).map((id) => byId.get(id)).filter((r): r is ReportInfo => !!r);
}
