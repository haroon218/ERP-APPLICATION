import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { map } from 'rxjs';
import { AuthStore } from './auth.store';

/** Lets signed-in users through; tries to restore the session first, else sends to /login. */
export const authGuard: CanActivateFn = (_route, state) => {
  const auth = inject(AuthStore);
  const router = inject(Router);
  return auth.restore().pipe(
    map((ok) => (ok ? true : router.createUrlTree(['/login'], { queryParams: { next: state.url } }))),
  );
};

/**
 * Route guard for a permission: `canActivate: [permissionGuard('sales.quick_sale.post')]`.
 * With several permissions any one of them lets the user in (like the server's RequireAny).
 *
 * It waits for the session to be restored: guards listed on one route run at the same time, so on
 * a reload of /pos the permissions are not loaded yet when this guard starts. Without a session it
 * answers false and leaves the redirect to authGuard.
 */
export function permissionGuard(...permissions: string[]): CanActivateFn {
  return () => {
    const auth = inject(AuthStore);
    const router = inject(Router);
    return auth.restore().pipe(
      map((ok) => {
        if (!ok) return false;
        return permissions.some((p) => auth.can(p)) ? true : router.createUrlTree(['/home'], { queryParams: { denied: permissions[0] } });
      }),
    );
  };
}
