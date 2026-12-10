import { Routes } from '@angular/router';
import { authGuard, permissionGuard } from './core/auth/auth.guard';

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
        canActivate: [permissionGuard('inventory.stock.view')],
        loadComponent: () => import('./features/items/stock.page').then((m) => m.StockPage),
      },
      {
        path: 'parties',
        canActivate: [permissionGuard('core.party.view')],
        loadChildren: () => import('./features/parties/parties.routes').then((m) => m.PARTY_ROUTES),
      },
      {
        path: 'purchase/quick',
        title: 'Quick Purchase',
        canActivate: [permissionGuard('purchase.bill.create')],
        loadComponent: () => import('./features/purchase/quick-purchase.page').then((m) => m.QuickPurchasePage),
      },
      {
        path: 'sales/quick',
        title: 'Quick Sale',
        canActivate: [permissionGuard('sales.quick_sale.create')],
        loadComponent: () => import('./features/sales/quick-sale.page').then((m) => m.QuickSalePage),
      },
      {
        path: 'credit/receive',
        title: 'Receive Payment',
        canActivate: [permissionGuard('acct.receipt.create')],
        loadComponent: () => import('./features/credit/receive-payment.page').then((m) => m.ReceivePaymentPage),
      },
      {
        path: 'credit/customers/:id',
        title: 'Customer khata',
        canActivate: [permissionGuard('core.party.view')],
        loadComponent: () => import('./features/credit/khata.page').then((m) => m.KhataPage),
      },
      {
        path: 'make/assembly',
        title: 'Assembly',
        canActivate: [permissionGuard('mfg.assembly.create')],
        loadComponent: () => import('./features/assembly/assembly.page').then((m) => m.AssemblyPage),
      },
      {
        path: 'make/break-bulk',
        title: 'Break Bulk',
        canActivate: [permissionGuard('mfg.assembly.create')],
        loadComponent: () => import('./features/assembly/break-bulk.page').then((m) => m.BreakBulkPage),
      },
    ],
  },
  { path: '**', redirectTo: 'home' },
];
