import { Routes } from '@angular/router';
import { permissionGuard } from '../../core/auth/auth.guard';

/** /purchase/... (permissions as in backend/internal/modules/purchase/http.go). */
export const PURCHASE_ROUTES: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'orders' },
  {
    path: 'quick',
    title: 'Quick Purchase',
    canActivate: [permissionGuard('purchase.quick_purchase.create')],
    loadComponent: () => import('./quick-purchase.page').then((m) => m.QuickPurchasePage),
  },
  {
    path: 'orders',
    title: 'Purchase orders',
    canActivate: [permissionGuard('purchase.order.view')],
    loadComponent: () => import('./order-list.page').then((m) => m.OrderListPage),
  },
  {
    path: 'orders/new',
    title: 'New purchase order',
    canActivate: [permissionGuard('purchase.order.create')],
    loadComponent: () => import('./order-form.page').then((m) => m.OrderFormPage),
  },
  {
    path: 'orders/:id',
    title: 'Purchase order',
    canActivate: [permissionGuard('purchase.order.view')],
    loadComponent: () => import('./order-detail.page').then((m) => m.OrderDetailPage),
  },
  {
    path: 'orders/:id/edit',
    title: 'Edit purchase order',
    canActivate: [permissionGuard('purchase.order.edit')],
    loadComponent: () => import('./order-form.page').then((m) => m.OrderFormPage),
  },
  {
    path: 'orders/:id/receive',
    title: 'Receive goods',
    canActivate: [permissionGuard('purchase.grn.create')],
    loadComponent: () => import('./receive.page').then((m) => m.ReceivePage),
  },
  {
    path: 'grns',
    title: 'Goods receipts',
    canActivate: [permissionGuard('purchase.grn.view')],
    loadComponent: () => import('./grn-list.page').then((m) => m.GrnListPage),
  },
  {
    path: 'grns/:id',
    title: 'Goods receipt',
    canActivate: [permissionGuard('purchase.grn.view')],
    loadComponent: () => import('./grn.page').then((m) => m.GrnPage),
  },
  {
    path: 'requisitions',
    title: 'Requisitions',
    canActivate: [permissionGuard('purchase.requisition.view')],
    loadComponent: () => import('./requisitions.page').then((m) => m.RequisitionListPage),
  },
  {
    path: 'requisitions/new',
    title: 'New requisition',
    canActivate: [permissionGuard('purchase.requisition.create')],
    loadComponent: () => import('./requisitions.page').then((m) => m.RequisitionFormPage),
  },
  {
    path: 'requisitions/:id',
    title: 'Requisition',
    canActivate: [permissionGuard('purchase.requisition.view')],
    loadComponent: () => import('./requisitions.page').then((m) => m.RequisitionDetailPage),
  },
  {
    path: 'rfqs',
    title: 'Price requests',
    canActivate: [permissionGuard('purchase.rfq.view')],
    loadComponent: () => import('./rfq.page').then((m) => m.RfqListPage),
  },
  {
    path: 'rfqs/new',
    title: 'New price request',
    canActivate: [permissionGuard('purchase.rfq.create')],
    data: { rfq: true },
    loadComponent: () => import('./requisitions.page').then((m) => m.RequisitionFormPage),
  },
  {
    path: 'rfqs/:id',
    title: 'Price request',
    canActivate: [permissionGuard('purchase.rfq.view')],
    loadComponent: () => import('./rfq.page').then((m) => m.RfqDetailPage),
  },
  {
    path: 'returns',
    title: 'Purchase returns',
    canActivate: [permissionGuard('purchase.return.view')],
    loadComponent: () => import('./purchase-returns.page').then((m) => m.PurchaseReturnListPage),
  },
  {
    path: 'returns/new',
    title: 'Return to vendor',
    canActivate: [permissionGuard('purchase.return.create')],
    loadComponent: () => import('./purchase-returns.page').then((m) => m.PurchaseReturnPage),
  },
  {
    path: 'returns/:id',
    title: 'Purchase return',
    canActivate: [permissionGuard('purchase.return.view')],
    loadComponent: () => import('./purchase-return.page').then((m) => m.PurchaseReturnDetailPage),
  },
  {
    path: 'bills',
    title: 'Vendor bills',
    canActivate: [permissionGuard('purchase.bill.view')],
    loadComponent: () => import('./bill-list.page').then((m) => m.BillListPage),
  },
  {
    path: 'bills/new',
    title: 'New vendor bill',
    canActivate: [permissionGuard('purchase.bill.create')],
    loadComponent: () => import('./bill-new.page').then((m) => m.BillNewPage),
  },
  {
    path: 'bills/:id',
    title: 'Vendor bill',
    canActivate: [permissionGuard('purchase.bill.view')],
    loadComponent: () => import('./bill-detail.page').then((m) => m.BillDetailPage),
  },
  {
    path: 'pay',
    title: 'Pay a vendor',
    canActivate: [permissionGuard('acct.payment.create')],
    loadComponent: () => import('./pay-vendor.page').then((m) => m.PayVendorPage),
  },
  {
    path: 'payables',
    title: 'Payables',
    canActivate: [permissionGuard('purchase.bill.view')],
    loadComponent: () => import('./payables.page').then((m) => m.PayablesPage),
  },
];
