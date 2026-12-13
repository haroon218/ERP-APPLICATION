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
        path: 'inventory/write-off',
        title: 'Write off',
        canActivate: [permissionGuard('inventory.adjustment.write_off')],
        loadComponent: () => import('./features/items/write-off.page').then((m) => m.WriteOffPage),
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
        title: 'Customer khata',
        canActivate: [permissionGuard('reports.credit.view', 'acct.receipt.view')],
        loadComponent: () => import('./features/credit/khata.page').then((m) => m.KhataPage),
      },
      {
        path: 'make',
        loadChildren: () => import('./features/assembly/make.routes').then((m) => m.MAKE_ROUTES),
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
