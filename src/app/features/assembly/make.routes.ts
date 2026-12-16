import { Routes } from '@angular/router';
import { permissionGuard } from '../../core/auth/auth.guard';

/** /make/... (permissions as in backend/internal/modules/mfg/http.go). */
export const MAKE_ROUTES: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'assembly' },
  {
    path: 'assembly',
    title: 'Assembly',
    canActivate: [permissionGuard('mfg.assembly.create')],
    loadComponent: () => import('./assembly.page').then((m) => m.AssemblyPage),
  },
  {
    path: 'unpack',
    title: 'Unpack',
    canActivate: [permissionGuard('mfg.assembly.create')],
    loadComponent: () => import('./unpack.page').then((m) => m.UnpackPage),
  },
  {
    path: 'break-bulk',
    title: 'Break Bulk',
    canActivate: [permissionGuard('mfg.assembly.create')],
    loadComponent: () => import('./break-bulk.page').then((m) => m.BreakBulkPage),
  },
  {
    path: 'mix',
    title: 'Mix',
    data: { kind: 'mix' },
    canActivate: [permissionGuard('mfg.assembly.create')],
    loadComponent: () => import('./mix.page').then((m) => m.MixPage),
  },
  {
    path: 'repack',
    title: 'Repack',
    data: { kind: 'repack' },
    canActivate: [permissionGuard('mfg.assembly.create')],
    loadComponent: () => import('./mix.page').then((m) => m.MixPage),
  },
  {
    path: 'bake',
    title: 'Bake plan',
    canActivate: [permissionGuard('mfg.assembly.view')],
    loadComponent: () => import('../bakery/bake-plan.page').then((m) => m.BakePlanPage),
  },
  {
    path: 'work-orders',
    title: 'Work orders',
    canActivate: [permissionGuard('mfg.work_order.view')],
    loadComponent: () => import('./work-order-list.page').then((m) => m.WorkOrderListPage),
  },
  {
    path: 'work-orders/new',
    title: 'New work order',
    canActivate: [permissionGuard('mfg.work_order.create')],
    loadComponent: () => import('./work-order-form.page').then((m) => m.WorkOrderFormPage),
  },
  {
    path: 'work-orders/:id',
    title: 'Work order',
    canActivate: [permissionGuard('mfg.work_order.view')],
    loadComponent: () => import('./work-order-detail.page').then((m) => m.WorkOrderDetailPage),
  },
  {
    path: 'costing',
    title: 'Costing card',
    canActivate: [permissionGuard('mfg.costing.view')],
    loadComponent: () => import('./costing-card.page').then((m) => m.CostingCardPage),
  },
  {
    path: 'trace',
    title: 'Lot trace',
    canActivate: [permissionGuard('mfg.assembly.view')],
    loadComponent: () => import('./lot-trace.page').then((m) => m.LotTracePage),
  },
];
