/** Any one of these opens the reports screen; each report checks its own permission on the server. */
export const REPORT_PERMISSIONS = ['reports.inventory.view', 'reports.sales.view', 'reports.purchase.view', 'reports.profit.view', 'reports.exec.view'] as const;
