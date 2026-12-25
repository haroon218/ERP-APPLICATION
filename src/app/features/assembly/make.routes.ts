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
    path: 'batches',
    title: 'Batches',
    canActivate: [permissionGuard('mfg.assembly.create')],
    loadComponent: () => import('./batch.page').then((m) => m.BatchPage),
  },
  {
    path: 'disassemble',
    title: 'Disassemble',
    canActivate: [permissionGuard('mfg.assembly.create')],
    loadComponent: () => import('./disassemble.page').then((m) => m.DisassemblePage),
  },
  {
    path: 'history',
    title: 'Production history',
    canActivate: [permissionGuard('mfg.assembly.view')],
    loadComponent: () => import('./history.page').then((m) => m.MakeHistoryPage),
  },
  {
    path: 'history/:id',
    title: 'Production record',
    canActivate: [permissionGuard('mfg.assembly.view')],
    loadComponent: () => import('./history-detail.page').then((m) => m.MakeHistoryDetailPage),
  },
  {
    path: 'recipes',
    title: 'Recipes',
    canActivate: [permissionGuard('mfg.bom.view')],
    loadComponent: () => import('./recipes.page').then((m) => m.RecipesPage),
  },
  {
    path: 'recipes/:id',
    title: 'Recipe',
    canActivate: [permissionGuard('mfg.bom.view')],
    loadComponent: () => import('./recipe-detail.page').then((m) => m.RecipeDetailPage),
  },
  {
    path: 'work-centers',
    title: 'Work centers',
    canActivate: [permissionGuard('mfg.work_center.view')],
    loadComponent: () => import('./work-centers.page').then((m) => m.WorkCentersPage),
  },
  {
    path: 'routings',
    title: 'Routings',
    canActivate: [permissionGuard('mfg.routing.view')],
    loadComponent: () => import('./routings.page').then((m) => m.RoutingsPage),
  },
  {
    path: 'mrp',
    title: 'Planning',
    canActivate: [permissionGuard('mfg.mrp.view')],
    loadComponent: () => import('./mrp.page').then((m) => m.MrpPage),
  },
  {
    path: 'subcontracting',
    title: 'Subcontracting',
    canActivate: [permissionGuard('mfg.subcontract.view')],
    loadComponent: () => import('./subcontract.page').then((m) => m.SubcontractPage),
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
