/**
 * Where a report row, a dashboard tile or a journal leads: a detail report with its filters and/or
 * the document it names. A document without a screen of its own opens nothing.
 */
export interface Drill {
  report?: string;
  params?: Record<string, string> | null;
  doc_type?: string;
  doc_id?: string;
}

export interface AppLink {
  route: string;
  query?: Record<string, string>;
}

const DOCS: Record<string, (id: string) => AppLink> = {
  'sales.invoice': (id) => ({ route: `/sales/invoices/${id}` }),
  'sales.order': (id) => ({ route: `/sales/orders/${id}` }),
  'sales.sales_order': (id) => ({ route: `/sales/orders/${id}` }),
  'purchase.vendor_bill': (id) => ({ route: `/purchase/bills/${id}` }),
  'purchase.grn': (id) => ({ route: `/purchase/grns/${id}` }),
  'purchase.purchase_order': (id) => ({ route: `/purchase/orders/${id}` }),
  'mfg.transformation': (id) => ({ route: `/make/history/${id}` }),
  'mfg.work_order': (id) => ({ route: `/make/work-orders/${id}` }),
  'acct.expense': (id) => ({ route: `/accounts/expenses/${id}` }),
  'acct.journal': (id) => ({ route: `/accounts/journals/${id}` }),
  'acct.cheque': (id) => ({ route: `/accounts/cheques/${id}` }),
  'acct.fixed_asset': (id) => ({ route: `/accounts/assets/${id}` }),
  'acct.asset_disposal': (id) => ({ route: `/accounts/assets/${id}` }),
  'acct.depreciation_run': () => ({ route: '/accounts/assets/depreciation' }),
  'mfg.subcontract': () => ({ route: '/make/subcontracting' }),
  'payroll.payslip': (id) => ({ route: `/payroll/payslips/${id}` }),
  'payroll.run': (id) => ({ route: `/payroll/runs/${id}` }),
  'wms.count': (id) => ({ route: `/warehouse/counts/${id}` }),
  'inventory.item': (id) => ({ route: `/items/${id}` }),
};

/** The screen of a document, or null when it has none. */
export function docLink(type: string | null | undefined, id: string | null | undefined): AppLink | null {
  return type && id && DOCS[type] ? DOCS[type](id) : null;
}

/** The screen a report opens on, with its filters in the address. */
export function reportLink(report: string, params?: Record<string, string> | null): AppLink {
  return { route: '/reports', query: { ...params, report } };
}

/** A document wins over a report: it is the more precise target. */
export function drillLink(d: Drill | null | undefined): AppLink | null {
  if (!d) return null;
  return docLink(d.doc_type, d.doc_id) ?? (d.report ? reportLink(d.report, d.params) : null);
}
