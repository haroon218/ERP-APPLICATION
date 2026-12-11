import { Routes } from '@angular/router';
import { provideTranslocoScope } from '@jsverse/transloco';
import { permissionGuard } from '../../core/auth/auth.guard';

const companies = () => import('./company-list.page').then((m) => m.CompanyListPage);
const company = () => import('./company-form.page').then((m) => m.CompanyFormPage);
const branches = () => import('./branch-list.page').then((m) => m.BranchListPage);
const branch = () => import('./branch-form.page').then((m) => m.BranchFormPage);
const warehouses = () => import('./warehouse-list.page').then((m) => m.WarehouseListPage);
const warehouse = () => import('./warehouse-form.page').then((m) => m.WarehouseFormPage);

/** Company, branch and warehouse setup (core endpoints). Text comes from the `settings` scope. */
export const SETTINGS_ROUTES: Routes = [
  {
    path: '',
    providers: [provideTranslocoScope('settings')],
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'companies' },
      { path: 'companies', title: 'Companies', canActivate: [permissionGuard('core.company.view', 'core.company.create')], loadComponent: companies },
      { path: 'companies/new', title: 'New company', canActivate: [permissionGuard('core.company.create')], loadComponent: company },
      { path: 'companies/:id', title: 'Company', canActivate: [permissionGuard('core.company.view')], loadComponent: company },
      { path: 'branches', title: 'Branches', canActivate: [permissionGuard('core.branch.view')], loadComponent: branches },
      { path: 'branches/new', title: 'New branch', canActivate: [permissionGuard('core.branch.create')], loadComponent: branch },
      { path: 'branches/:id', title: 'Branch', canActivate: [permissionGuard('core.branch.view')], loadComponent: branch },
      { path: 'warehouses', title: 'Warehouses', canActivate: [permissionGuard('core.warehouse.view')], loadComponent: warehouses },
      { path: 'warehouses/new', title: 'New warehouse', canActivate: [permissionGuard('core.warehouse.create')], loadComponent: warehouse },
      { path: 'warehouses/:id', title: 'Warehouse', canActivate: [permissionGuard('core.warehouse.view')], loadComponent: warehouse },
    ],
  },
];
