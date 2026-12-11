import { Routes } from '@angular/router';
import { permissionGuard } from '../core/auth/auth.guard';

/** /m: the handheld scanner layout for warehouse staff (text from the `scanner` scope). */
export const MOBILE_ROUTES: Routes = [
  {
    path: '',
    loadComponent: () => import('./mobile-shell').then((m) => m.MobileShellComponent),
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'tasks' },
      { path: 'tasks', title: 'My tasks', loadComponent: () => import('./tasks.page').then((m) => m.MobileTasksPage) },
      { path: 'tasks/:id', title: 'Task', loadComponent: () => import('./task.page').then((m) => m.MobileTaskPage) },
      { path: 'scan', title: 'Lookup', loadComponent: () => import('./lookup.page').then((m) => m.MobileLookupPage) },
      {
        path: 'count',
        title: 'Count',
        canActivate: [permissionGuard('wms.count.edit')],
        loadComponent: () => import('./count.page').then((m) => m.MobileCountPage),
      },
    ],
  },
];
