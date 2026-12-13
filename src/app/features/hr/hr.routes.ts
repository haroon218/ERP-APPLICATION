import { Routes } from '@angular/router';
import { provideTranslocoScope } from '@jsverse/transloco';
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
    path: 'attendance/review',
    title: 'Punch review',
    canActivate: [permissionGuard('hr.attendance.approve', 'hr.attendance.create')],
    loadComponent: () => import('./punches.page').then((m) => m.PunchesPage),
  },
  {
    path: 'setup',
    title: 'HR setup',
    canActivate: [permissionGuard('hr.department.view', 'hr.shift.view', 'hr.leave_type.create')],
    loadComponent: () => import('./hr-setup.page').then((m) => m.HrSetupPage),
  },
  {
    path: 'leave',
    title: 'Leave',
    canActivate: [permissionGuard('hr.leave_request.view', 'hr.leave_request.approve')],
    loadComponent: () => import('./leave.page').then((m) => m.LeavePage),
  },
  {
    path: 'roster',
    title: 'Roster',
    canActivate: [permissionGuard('hr.roster.view', 'hr.roster.edit')],
    providers: [provideTranslocoScope('roster')],
    loadComponent: () => import('./roster.page').then((m) => m.RosterPage),
  },
];
