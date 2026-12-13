import { Routes } from '@angular/router';
import { permissionGuard } from '../../core/auth/auth.guard';

/** /payroll/... (permissions as in backend/internal/modules/payroll/http.go). */
export const PAYROLL_ROUTES: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'runs' },
  {
    path: 'runs',
    title: 'Payroll runs',
    canActivate: [permissionGuard('payroll.run.view')],
    loadComponent: () => import('./run-list.page').then((m) => m.RunListPage),
  },
  {
    path: 'runs/:id',
    title: 'Payroll run',
    canActivate: [permissionGuard('payroll.run.view')],
    loadComponent: () => import('./run-detail.page').then((m) => m.RunDetailPage),
  },
  {
    path: 'setup',
    title: 'Payroll setup',
    canActivate: [permissionGuard('payroll.component.view', 'payroll.structure.view')],
    loadComponent: () => import('./setup.page').then((m) => m.PayrollSetupPage),
  },
  {
    path: 'salaries',
    title: 'Salaries',
    canActivate: [permissionGuard('payroll.salary.view', 'payroll.salary.create', 'payroll.salary.approve')],
    loadComponent: () => import('./salaries.page').then((m) => m.SalariesPage),
  },
  {
    path: 'loans',
    title: 'Loans and advances',
    canActivate: [permissionGuard('payroll.loan.view')],
    loadComponent: () => import('./loans.page').then((m) => m.LoansPage),
  },
  {
    path: 'inputs',
    title: 'Monthly inputs',
    canActivate: [permissionGuard('payroll.run.edit')],
    loadComponent: () => import('./inputs.page').then((m) => m.PayrollInputsPage),
  },
  {
    // GET /payroll/payslips/{id} is also self-service: the server decides who may read it.
    path: 'payslips/:id',
    title: 'Payslip',
    loadComponent: () => import('./payslip.page').then((m) => m.PayslipPage),
  },
];
