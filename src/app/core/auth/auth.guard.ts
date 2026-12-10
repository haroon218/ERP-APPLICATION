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

/** Route guard for a permission: `canActivate: [authGuard, permissionGuard('sales.quick_sale.create')]`. */
export function permissionGuard(permission: string): CanActivateFn {
  return () => {
    const auth = inject(AuthStore);
    const router = inject(Router);
    return auth.can(permission) ? true : router.createUrlTree(['/home'], { queryParams: { denied: permission } });
  };
}
