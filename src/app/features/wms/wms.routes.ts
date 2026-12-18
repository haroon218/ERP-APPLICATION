import { Routes } from '@angular/router';
import { permissionGuard } from '../../core/auth/auth.guard';

/** /warehouse/... (permissions as in backend/internal/modules/wms/http.go). */
export const WMS_ROUTES: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'tasks' },
  {
    path: 'tasks',
    title: 'Warehouse tasks',
    canActivate: [permissionGuard('wms.task.view')],
    loadComponent: () => import('./tasks.page').then((m) => m.WmsTasksPage),
  },
  {
    path: 'receiving',
    title: 'Receiving',
    canActivate: [permissionGuard('wms.asn.view')],
    loadComponent: () => import('./receiving.page').then((m) => m.WmsReceivingPage),
  },
  {
    path: 'putaway',
    title: 'Putaway',
    canActivate: [permissionGuard('wms.task.create')],
    loadComponent: () => import('./putaway.page').then((m) => m.WmsPutawayPage),
  },
  {
    path: 'locations',
    title: 'Locations',
    canActivate: [permissionGuard('wms.bin.view')],
    loadComponent: () => import('./locations.page').then((m) => m.WmsLocationsPage),
  },
  {
    path: 'shipping',
    title: 'Shipping',
    canActivate: [permissionGuard('wms.shipment.view', 'wms.wave.create')],
    loadComponent: () => import('./shipping.page').then((m) => m.WmsShippingPage),
  },
  {
    path: 'counts',
    title: 'Stock counts',
    canActivate: [permissionGuard('wms.count.view')],
    loadComponent: () => import('./counts.page').then((m) => m.WmsCountsPage),
  },
  {
    path: 'counts/:id',
    title: 'Count sheet',
    canActivate: [permissionGuard('wms.count.view')],
    loadComponent: () => import('./count-sheet.page').then((m) => m.WmsCountSheetPage),
  },
  {
    path: 'transfers',
    title: 'Transfers',
    canActivate: [permissionGuard('inventory.transfer.view')],
    loadComponent: () => import('./transfers.page').then((m) => m.WmsTransfersPage),
  },
];
