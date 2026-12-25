import { Routes } from '@angular/router';
import { permissionGuard } from '../../core/auth/auth.guard';
import { PARTY_LEDGER_PERMISSIONS } from './parties.api';

const list = () => import('./party-list.page').then((m) => m.PartyListPage);
const form = () => import('./party-form.page').then((m) => m.PartyFormPage);

export const PARTY_ROUTES: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'customers' },
  { path: 'customers', title: 'Customers', data: { kind: 'customer' }, loadComponent: list },
  { path: 'vendors', title: 'Vendors', data: { kind: 'vendor' }, loadComponent: list },
  {
    path: 'customers/new',
    title: 'New customer',
    data: { kind: 'customer' },
    canActivate: [permissionGuard('core.party.create')],
    loadComponent: form,
  },
  {
    path: 'vendors/new',
    title: 'New vendor',
    data: { kind: 'vendor' },
    canActivate: [permissionGuard('core.party.create')],
    loadComponent: form,
  },
  { path: 'customers/:id', title: 'Customer', data: { kind: 'customer' }, loadComponent: form },
  {
    path: 'vendors/:id/account',
    title: 'Vendor account',
    data: { kind: 'vendor' },
    canActivate: [permissionGuard(...PARTY_LEDGER_PERMISSIONS)],
    loadComponent: () => import('./party-account.page').then((m) => m.PartyAccountPage),
  },
  { path: 'vendors/:id', title: 'Vendor', data: { kind: 'vendor' }, loadComponent: form },
];
