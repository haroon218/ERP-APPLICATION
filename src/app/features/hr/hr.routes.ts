import { Routes } from '@angular/router';
import { permissionGuard } from '../../core/auth/auth.guard';

/** /people/... (permissions as in backend/internal/modules/hr/http.go). */
export const HR_ROUTES: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'employees' },
  {
    path: 'employees',
    title: 'Employees',
    canActivate: [permissionGuard('hr.employee.view')],
    loadComponent: () => import('./employee-list.page').then((m) => m.EmployeeListPage),
  },
  {
    path: 'employees/new',
    title: 'New employee',
    canActivate: [permissionGuard('hr.employee.create')],
    loadComponent: () => import('./employee-form.page').then((m) => m.EmployeeFormPage),
  },
  {
    path: 'employees/:id',
    title: 'Employee',
    canActivate: [permissionGuard('hr.employee.view')],
    loadComponent: () => import('./employee-form.page').then((m) => m.EmployeeFormPage),
  },
  {
    path: 'attendance',
    title: 'Attendance',
    canActivate: [permissionGuard('hr.attendance.view')],
    loadComponent: () => import('./attendance.page').then((m) => m.AttendancePage),
  },
  {
    path: 'leave',
    title: 'Leave',
    canActivate: [permissionGuard('hr.leave_request.view', 'hr.leave_request.approve')],
    loadComponent: () => import('./leave.page').then((m) => m.LeavePage),
  },
];
