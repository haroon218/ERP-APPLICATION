import { ErrorHandler, Injectable, inject } from '@angular/core';
import { ToastService } from '../notify/toast.service';
import { isProblem } from './problem';

/** Last line of defence: logs unexpected errors and tells the user without losing their screen. */
@Injectable()
export class GlobalErrorHandler implements ErrorHandler {
  private readonly toast = inject(ToastService);
  private lastShown = 0;

  handleError(error: unknown): void {
    // API problems were already shown by the problem interceptor.
    if (isProblem(error)) return;
    console.error(error);
    const now = Date.now();
    if (now - this.lastShown < 3000) return; // do not flood the screen
    this.lastShown = now;
    this.toast.error('Something went wrong on this screen', 'Your data is safe. Try the action again or reload.');
  }
}
