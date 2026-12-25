import { inject } from '@angular/core';
import { CanActivateFn, Router, Routes } from '@angular/router';
import { PlatformSessionStore } from '../../core/auth/platform-session.store';

/** Lets a signed-in operator through; otherwise the operator sign-in. Company sign-ins do not count. */
export const platformGuard: CanActivateFn = () =>
  inject(PlatformSessionStore).token() ? true : inject(Router).createUrlTree(['/platform/sign-in']);

/** The operator console under /platform. Text comes from the `platform` scope (app.routes.ts). */
export const PLATFORM_ROUTES: Routes = [
  {
    path: 'sign-in',
    title: 'Platform admin sign-in',
    loadComponent: () => import('./platform-sign-in.page').then((m) => m.PlatformSignInPage),
  },
  {
    path: '',
    canActivate: [platformGuard],
    loadComponent: () => import('./platform-shell').then((m) => m.PlatformShellComponent),
    children: [
      {
        path: '',
        pathMatch: 'full',
        title: 'Company accounts',
        loadComponent: () => import('./accounts.page').then((m) => m.PlatformAccountsPage),
      },
      {
        path: 'accounts/new',
        title: 'New company account',
        loadComponent: () => import('./account-form.page').then((m) => m.PlatformAccountFormPage),
      },
      {
        path: 'plans',
        title: 'Plans',
        loadComponent: () => import('./plans.page').then((m) => m.PlatformPlansPage),
      },
      {
        path: 'operators',
        title: 'Operators',
        loadComponent: () => import('./operators.page').then((m) => m.PlatformOperatorsPage),
      },
      {
        path: 'accounts/:id',
        title: 'Company account',
        loadComponent: () => import('./account.page').then((m) => m.PlatformAccountPage),
      },
    ],
  },
  { path: '**', redirectTo: '' },
];
