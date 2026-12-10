import { Directive, TemplateRef, ViewContainerRef, effect, inject, input } from '@angular/core';
import { AuthStore } from '../auth/auth.store';

/** Structural directive: `<button *erpCan="'sales.invoice.post'">Post</button>`. */
@Directive({ selector: '[erpCan]' })
export class CanDirective {
  private readonly auth = inject(AuthStore);
  private readonly tpl = inject(TemplateRef<unknown>);
  private readonly vcr = inject(ViewContainerRef);
  private shown = false;

  readonly erpCan = input.required<string>();

  constructor() {
    effect(() => {
      const allowed = this.auth.can(this.erpCan());
      if (allowed && !this.shown) {
        this.vcr.createEmbeddedView(this.tpl);
        this.shown = true;
      } else if (!allowed && this.shown) {
        this.vcr.clear();
        this.shown = false;
      }
    });
  }
}
