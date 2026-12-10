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
    // GET /payroll/payslips/{id} is also self-service: the server decides who may read it.
    path: 'payslips/:id',
    title: 'Payslip',
    loadComponent: () => import('./payslip.page').then((m) => m.PayslipPage),
  },
];
