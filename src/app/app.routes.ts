import { Routes } from '@angular/router';
import { provideTranslocoScope } from '@jsverse/transloco';
import { authGuard, permissionGuard } from './core/auth/auth.guard';
import { REPORT_PERMISSIONS } from './core/auth/report-permissions';

export const routes: Routes = [
  {
    path: 'login',
    title: 'Sign in',
    loadComponent: () => import('./features/auth/login.page').then((m) => m.LoginPage),
  },
  {
    // Operator console (platform super admin): company accounts and their modules. Outside the
    // company shell, with its own sign-in and session (PlatformSessionStore).
    path: 'platform',
    providers: [provideTranslocoScope('platform')],
    loadChildren: () => import('./features/platform/platform.routes').then((m) => m.PLATFORM_ROUTES),
  },
  {
    // The register runs full screen, outside the back-office shell, in its own lazy bundle (docs/10).
    path: 'pos',
    title: 'Point of sale',
    canActivate: [authGuard, permissionGuard('pos.sale.create', 'pos.shift.open')],
    providers: [provideTranslocoScope('pos')],
    loadComponent: () => import('./pos/pos.page').then((m) => m.PosPage),
  },
  {
    // Kitchen Display (R4, ADR-0041): full screen on the kitchen's screen, outside the shell.
    path: 'kds',
    title: 'Kitchen Display',
    canActivate: [authGuard, permissionGuard('pos.kitchen.view', 'pos.kitchen.prepare')],
    providers: [provideTranslocoScope('pos')],
    loadComponent: () => import('./pos/kds.page').then((m) => m.KdsPage),
  },
  {
    // Handheld scanner for warehouse staff: phone-sized, full screen, outside the shell (docs/08).
    path: 'm',
    canActivate: [authGuard, permissionGuard('wms.task.view')],
    providers: [provideTranslocoScope('scanner')],
    loadChildren: () => import('./mobile-wms/mobile.routes').then((m) => m.MOBILE_ROUTES),
  },
  {
    path: '',
    canActivate: [authGuard],
    loadComponent: () => import('./core/layout/shell').then((m) => m.ShellComponent),
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'home' },
      {
        path: 'home',
        title: 'Dashboard',
        loadComponent: () => import('./features/dashboard/dashboard.page').then((m) => m.DashboardPage),
      },
      {
        path: 'menu/:section',
        title: 'Overview',
        loadComponent: () => import('./core/layout/module.page').then((m) => m.ModulePage),
      },
      {
        path: 'items',
        canActivate: [permissionGuard('inventory.item.view')],
        loadChildren: () => import('./features/items/items.routes').then((m) => m.ITEM_ROUTES),
      },
      {
        path: 'inventory/stock',
        title: 'Stock on hand',
        canActivate: [permissionGuard('reports.inventory.view')],
        loadComponent: () => import('./features/items/stock.page').then((m) => m.StockPage),
      },
      {
        path: 'inventory/expiring',
        title: 'Expiring stock',
        canActivate: [permissionGuard('reports.inventory.view')],
        loadComponent: () => import('./features/items/expiring.page').then((m) => m.ExpiringPage),
      },
      {
        path: 'inventory/serials',
        title: 'Serial numbers',
        canActivate: [permissionGuard('inventory.item.view')],
        loadComponent: () => import('./features/items/serials.page').then((m) => m.SerialsPage),
      },
      {
        path: 'inventory/warranty-claims',
        title: 'Warranty claims',
        canActivate: [permissionGuard('inventory.warranty.view')],
        loadComponent: () => import('./features/items/warranty-claims.page').then((m) => m.WarrantyClaimsPage),
      },
      {
        path: 'inventory/write-off',
        title: 'Write off',
        canActivate: [permissionGuard('inventory.adjustment.write_off')],
        loadComponent: () => import('./features/items/write-off.page').then((m) => m.WriteOffPage),
      },
      {
        path: 'inventory/shelf-labels',
        title: 'Shelf labels',
        canActivate: [permissionGuard('inventory.item.view')],
        loadComponent: () => import('./features/items/shelf-labels.page').then((m) => m.ShelfLabelsPage),
      },
      {
        path: 'inventory/price-lists',
        title: 'Price Lists',
        canActivate: [permissionGuard('inventory.price_list.view')],
        loadComponent: () => import('./features/items/price-lists.page').then((m) => m.PriceListsPage),
      },
      {
        path: 'inventory/opening-stock',
        title: 'Opening Stock',
        canActivate: [permissionGuard('inventory.opening.post')],
        loadComponent: () => import('./features/items/opening-stock.page').then((m) => m.OpeningStockPage),
      },
      {
        path: 'purchase/reorder',
        title: 'Reorder Suggestions',
        canActivate: [permissionGuard('inventory.item.view')],
        loadComponent: () => import('./features/items/reorder.page').then((m) => m.ReorderPage),
      },
      {
        path: 'inventory/markdowns',
        title: 'Markdowns',
        canActivate: [permissionGuard('inventory.markdown.view')],
        loadComponent: () => import('./features/items/markdowns.page').then((m) => m.MarkdownsPage),
      },
      {
        path: 'inventory/count',
        title: 'Stock count',
        canActivate: [permissionGuard('inventory.adjustment.create')],
        loadComponent: () => import('./features/items/stock-count.page').then((m) => m.StockCountPage),
      },
      {
        path: 'parties',
        canActivate: [permissionGuard('core.party.view')],
        loadChildren: () => import('./features/parties/parties.routes').then((m) => m.PARTY_ROUTES),
      },
      {
        path: 'purchase',
        loadChildren: () => import('./features/purchase/purchase.routes').then((m) => m.PURCHASE_ROUTES),
      },
      {
        path: 'sales/quick',
        title: 'Quick Sale',
        canActivate: [permissionGuard('sales.quick_sale.post')],
        loadComponent: () => import('./features/sales/quick-sale.page').then((m) => m.QuickSalePage),
      },
      {
        path: 'sales/invoices',
        title: 'Sales invoices',
        canActivate: [permissionGuard('sales.invoice.view')],
        loadComponent: () => import('./features/sales/invoice-list.page').then((m) => m.InvoiceListPage),
      },
      {
        path: 'sales/invoices/:id',
        title: 'Sales invoice',
        canActivate: [permissionGuard('sales.invoice.view')],
        loadComponent: () => import('./features/sales/invoice-detail.page').then((m) => m.InvoiceDetailPage),
      },
      {
        path: 'sales/returns',
        title: 'Sales returns',
        canActivate: [permissionGuard('sales.return.view')],
        loadComponent: () => import('./features/sales/return-list.page').then((m) => m.ReturnListPage),
      },
      {
        path: 'sales/quotations',
        title: 'Quotations',
        canActivate: [permissionGuard('sales.quotation.view')],
        loadComponent: () => import('./features/sales/doc-lists.page').then((m) => m.QuotationListPage),
      },
      {
        path: 'sales/quotations/new',
        title: 'New quotation',
        canActivate: [permissionGuard('sales.quotation.create')],
        data: { mode: 'quotation' },
        loadComponent: () => import('./features/sales/doc-form.page').then((m) => m.SalesDocFormPage),
      },
      {
        path: 'sales/orders',
        title: 'Sales orders',
        canActivate: [permissionGuard('sales.order.view')],
        loadComponent: () => import('./features/sales/doc-lists.page').then((m) => m.SalesOrderListPage),
      },
      {
        path: 'sales/orders/new',
        title: 'New sales order',
        canActivate: [permissionGuard('sales.order.post')],
        data: { mode: 'order' },
        loadComponent: () => import('./features/sales/doc-form.page').then((m) => m.SalesDocFormPage),
      },
      {
        path: 'sales/orders/:id',
        title: 'Sales order',
        canActivate: [permissionGuard('sales.order.view')],
        loadComponent: () => import('./features/sales/order-detail.page').then((m) => m.SalesOrderDetailPage),
      },
      {
        path: 'sales/deliveries',
        title: 'Deliveries',
        canActivate: [permissionGuard('sales.delivery.view')],
        loadComponent: () => import('./features/sales/doc-lists.page').then((m) => m.DeliveryListPage),
      },
      {
        path: 'sales/recurring',
        title: 'Recurring Invoices',
        canActivate: [permissionGuard('sales.invoice.view')],
        loadComponent: () => import('./features/sales/recurring.page').then((m) => m.RecurringPage),
      },
      {
        path: 'sales/commissions',
        title: 'Commissions',
        canActivate: [permissionGuard('sales.commission.view')],
        loadComponent: () => import('./features/sales/commissions.page').then((m) => m.CommissionsPage),
      },
      {
        path: 'sales/preorders',
        title: 'Pre-orders',
        canActivate: [permissionGuard('sales.preorder.view')],
        loadComponent: () => import('./features/bakery/preorders.page').then((m) => m.PreordersPage),
      },
      {
        path: 'inventory/day-end',
        title: 'Day-end waste',
        canActivate: [permissionGuard('inventory.adjustment.view')],
        loadComponent: () => import('./features/bakery/day-end-waste.page').then((m) => m.DayEndWastePage),
      },
      {
        path: 'sales/routes',
        title: 'Routes and Targets',
        canActivate: [permissionGuard('sales.route.view')],
        loadComponent: () => import('./features/sales/routes.page').then((m) => m.SalesRoutesPage),
      },
      {
        path: 'credit/due',
        title: 'Due list',
        canActivate: [permissionGuard('reports.credit.view')],
        loadComponent: () => import('./features/credit/due-list.page').then((m) => m.DueListPage),
      },
      {
        path: 'accounts/chart',
        title: 'Chart of accounts',
        canActivate: [permissionGuard('acct.account.view')],
        loadComponent: () => import('./features/accounts/chart.page').then((m) => m.ChartPage),
      },
      {
        path: 'accounts/journals',
        title: 'Journal entries',
        canActivate: [permissionGuard('acct.journal.view')],
        loadComponent: () => import('./features/accounts/journal-list.page').then((m) => m.JournalListPage),
      },
      {
        path: 'accounts/journals/new',
        title: 'New journal entry',
        canActivate: [permissionGuard('acct.journal.post_manual')],
        loadComponent: () => import('./features/accounts/journal-form.page').then((m) => m.JournalFormPage),
      },
      {
        path: 'accounts/opening-balances',
        title: 'Opening balances',
        canActivate: [permissionGuard('acct.journal.post_manual')],
        data: { opening: true },
        loadComponent: () => import('./features/accounts/journal-form.page').then((m) => m.JournalFormPage),
      },
      {
        path: 'accounts/journals/:id',
        title: 'Journal',
        canActivate: [permissionGuard('acct.journal.view')],
        loadComponent: () => import('./features/accounts/journal-detail.page').then((m) => m.JournalDetailPage),
      },
      {
        path: 'accounts/statements',
        title: 'Financial statements',
        canActivate: [permissionGuard('reports.acct.view')],
        loadComponent: () => import('./features/accounts/statements.page').then((m) => m.StatementsPage),
      },
      {
        path: 'accounts/bank',
        title: 'Bank and cash',
        canActivate: [permissionGuard('acct.bank_account.view')],
        loadComponent: () => import('./features/accounts/bank.page').then((m) => m.BankPage),
      },
      {
        path: 'accounts/bank/:id',
        title: 'Bank account',
        canActivate: [permissionGuard('acct.bank_account.view')],
        loadComponent: () => import('./features/accounts/bank-account.page').then((m) => m.BankAccountPage),
      },
      {
        path: 'accounts/cheques',
        title: 'Cheques',
        canActivate: [permissionGuard('acct.cheque.view')],
        loadComponent: () => import('./features/accounts/cheques.page').then((m) => m.ChequesPage),
      },
      {
        path: 'accounts/tax',
        title: 'Tax',
        canActivate: [permissionGuard('acct.tax.view')],
        loadComponent: () => import('./features/accounts/tax.page').then((m) => m.TaxPage),
      },
      {
        path: 'accounts/periods',
        title: 'Periods and year end',
        canActivate: [permissionGuard('core.fiscal_period.view')],
        loadComponent: () => import('./features/accounts/periods.page').then((m) => m.PeriodsPage),
      },
      {
        path: 'accounts/expenses',
        title: 'Expenses',
        canActivate: [permissionGuard('acct.expense.view', 'acct.expense.create')],
        loadComponent: () => import('./features/accounts/expense-list.page').then((m) => m.ExpenseListPage),
      },
      {
        path: 'accounts/expenses/new',
        title: 'Record expense',
        canActivate: [permissionGuard('acct.expense.create')],
        loadComponent: () => import('./features/accounts/expense-form.page').then((m) => m.ExpenseFormPage),
      },
      {
        path: 'accounts/expenses/:id',
        title: 'Expense',
        canActivate: [permissionGuard('acct.expense.view', 'acct.expense.create')],
        loadComponent: () => import('./features/accounts/expense-detail.page').then((m) => m.ExpenseDetailPage),
      },
      {
        path: 'sales/returns/without-sale',
        title: 'Return without the sale',
        canActivate: [permissionGuard('sales.return.without_invoice')],
        loadComponent: () => import('./features/sales/loose-return.page').then((m) => m.LooseReturnPage),
      },
      {
        path: 'sales/returns/new',
        title: 'Return goods',
        canActivate: [permissionGuard('sales.return.post')],
        loadComponent: () => import('./features/sales/return.page').then((m) => m.ReturnPage),
      },
      {
        path: 'sales/approval',
        title: 'On Approval',
        canActivate: [permissionGuard('sales.approval_note.view', 'sales.approval_note.post')],
        loadComponent: () => import('./features/sales/approval.page').then((m) => m.ApprovalPage),
      },
      {
        path: 'sales/approval/new',
        title: 'Give on approval',
        canActivate: [permissionGuard('sales.approval_note.post')],
        loadComponent: () => import('./features/sales/approval-form.page').then((m) => m.ApprovalFormPage),
      },
      {
        path: 'credit/lend',
        title: 'Lend Cash',
        canActivate: [permissionGuard('sales.loan.post')],
        loadComponent: () => import('./features/credit/lend-cash.page').then((m) => m.LendCashPage),
      },
      {
        path: 'credit/receive',
        title: 'Receive Payment',
        canActivate: [permissionGuard('acct.receipt.post')],
        loadComponent: () => import('./features/credit/receive-payment.page').then((m) => m.ReceivePaymentPage),
      },
      {
        path: 'credit/customers/:id',
        title: 'Customer account',
        canActivate: [permissionGuard('reports.credit.view', 'acct.receipt.view')],
        data: { kind: 'customer' },
        loadComponent: () => import('./features/parties/party-account.page').then((m) => m.PartyAccountPage),
      },
      {
        path: 'credit/loans',
        title: 'Cash lent',
        canActivate: [permissionGuard('sales.loan.view', 'sales.loan.post')],
        loadComponent: () => import('./features/credit/loan-list.page').then((m) => m.LoanListPage),
      },
      {
        path: 'credit/loans/:id',
        title: 'Loan',
        canActivate: [permissionGuard('sales.loan.view')],
        loadComponent: () => import('./features/credit/loan-detail.page').then((m) => m.LoanDetailPage),
      },
      {
        path: 'make',
        loadChildren: () => import('./features/assembly/make.routes').then((m) => m.MAKE_ROUTES),
      },
      {
        path: 'projects',
        loadChildren: () => import('./features/projects/projects.routes').then((m) => m.PROJECTS_ROUTES),
      },
      {
        path: 'warehouse',
        loadChildren: () => import('./features/wms/wms.routes').then((m) => m.WMS_ROUTES),
      },
      {
        path: 'people',
        loadChildren: () => import('./features/hr/hr.routes').then((m) => m.HR_ROUTES),
      },
      {
        path: 'payroll',
        loadChildren: () => import('./features/payroll/payroll.routes').then((m) => m.PAYROLL_ROUTES),
      },
      {
        path: 'reports',
        title: 'Reports',
        canActivate: [permissionGuard(...REPORT_PERMISSIONS)],
        loadComponent: () => import('./features/reports/reports.page').then((m) => m.ReportsPage),
      },
      {
        path: 'settings',
        loadChildren: () => import('./features/settings/settings.routes').then((m) => m.SETTINGS_ROUTES),
      },
    ],
  },
  { path: '**', redirectTo: 'home' },
];
