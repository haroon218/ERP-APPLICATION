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
    path: 'shipping/:id',
    title: 'Ship an order',
    canActivate: [permissionGuard('sales.order.view')],
    loadComponent: () => import('./ship-order.page').then((m) => m.ShipOrderPage),
  },
  {
    path: 'shipments/:id',
    title: 'Shipment',
    canActivate: [permissionGuard('wms.shipment.view')],
    loadComponent: () => import('./shipment.page').then((m) => m.ShipmentPage),
  },
  {
    path: 'gate',
    title: 'Gate',
    canActivate: [permissionGuard('wms.gate_entry.create')],
    loadComponent: () => import('./gate.page').then((m) => m.GatePage),
  },
  {
    path: 'qc',
    title: 'Quality check',
    canActivate: [permissionGuard('wms.qc.decide')],
    loadComponent: () => import('./qc.page').then((m) => m.QcPage),
  },
  {
    path: 'kits',
    title: 'Kits',
    canActivate: [permissionGuard('wms.task.create')],
    loadComponent: () => import('./kits.page').then((m) => m.KitsPage),
  },
  {
    path: 'kits/:id',
    title: 'Kit',
    canActivate: [permissionGuard('wms.task.view')],
    loadComponent: () => import('./kit.page').then((m) => m.KitPage),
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
