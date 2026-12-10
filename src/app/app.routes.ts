import { Routes } from '@angular/router';
import { authGuard, permissionGuard } from './core/auth/auth.guard';
import { REPORT_PERMISSIONS } from './core/auth/report-permissions';

export const routes: Routes = [
  {
    path: 'login',
    title: 'Sign in',
    loadComponent: () => import('./features/auth/login.page').then((m) => m.LoginPage),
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
    ],
  },
  { path: '**', redirectTo: 'home' },
];
