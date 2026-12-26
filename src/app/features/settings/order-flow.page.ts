import { ChangeDetectionStrategy, Component, effect, inject, signal, untracked } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { translator } from '../../core/i18n/translator';
import { ToastService } from '../../core/notify/toast.service';
import { OrderRule, OrderSettings, PosApi } from '../../pos/pos.api';
import { ButtonComponent, CardComponent, DecimalInputComponent, ErrorStateComponent, FormFieldComponent, PageHeaderComponent, ProblemNoteComponent, SkeletonComponent } from '../../shared/ui';
import { loadState } from '../../shared/util/load';
import { SETTINGS_FORM_STYLES } from './settings-shared';

/** One reason on each line. */
export function reasonLines(text: string): string[] {
  return [...new Set(text.split('\n').map((x) => x.trim()).filter(Boolean))];
}

/**
 * Settings → Order Flow: for each order type, whether an order is cooked at once or waits to be accepted, who may
 * accept and refuse it, its times, and whether the till may change it freely; and the reasons staff choose from.
 */
@Component({
  selector: 'erp-order-flow-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, ButtonComponent, CardComponent, DecimalInputComponent, ErrorStateComponent, FormFieldComponent, PageHeaderComponent, ProblemNoteComponent, SkeletonComponent],
  styles: [
    SETTINGS_FORM_STYLES,
    `.types { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: var(--sp-4); align-items: start; margin-bottom: var(--sp-4); }
     .stack { display: grid; gap: var(--sp-4); }
     .two { display: grid; grid-template-columns: 1fr 1fr; gap: var(--sp-4); }
     fieldset { border: 0; margin: 0; padding: 0; }
     legend { font-weight: 600; font-size: 13px; padding: 0; margin-bottom: 4px; }
     fieldset label { display: flex; gap: var(--sp-2); align-items: center; min-height: 34px; }
     textarea { width: 100%; }
     @media (max-width: 700px) { .two { grid-template-columns: 1fr; } }`,
  ],
  template: `
    <erp-page-header [title]="'settings.orderFlow.title' | transloco" [subtitle]="'settings.orderFlow.subtitle' | transloco">
      <button erp-button variant="primary" type="button" [disabled]="saving() || !v()" (click)="save()">{{ 'common.save' | transloco }}</button>
    </erp-page-header>
    <erp-problem-note [problem]="problem()" />
    @if (data.error(); as e) {
      <erp-error-state [problem]="e" (retry)="load()" />
    } @else if (v(); as s) {
      <div class="types">
        @for (r of s.rules; track r.order_type) {
          <erp-card [title]="'settings.orderType.' + r.order_type | transloco" [attr.data-rule]="r.order_type">
            <div class="stack">
              <fieldset>
                <legend>{{ 'settings.orderFlow.accept' | transloco }}</legend>
                @for (a of modes; track a) {
                  <label><input type="radio" [name]="'accept-' + r.order_type" [value]="a" [checked]="r.accept === a" (change)="set(r, { accept: a })" /> {{ 'settings.orderFlow.' + a | transloco }}</label>
                }
              </fieldset>
              @if (r.accept === 'manual') {
                <fieldset data-accept-roles>
                  <legend>{{ 'settings.orderFlow.acceptRoles' | transloco }}</legend>
                  @for (o of s.roles; track o.id) {
                    @if (o.can_accept || r.accept_roles.includes(o.id)) {
                      <label><input type="checkbox" [checked]="r.accept_roles.includes(o.id)" (change)="toggle(r, 'accept_roles', o.id)" /> {{ o.name }} @if (!o.can_accept) { <span class="muted">({{ 'settings.orderFlow.noPermission' | transloco }})</span> }</label>
                    }
                  }
                </fieldset>
              }
              <fieldset>
                <legend>{{ 'settings.orderFlow.rejectRoles' | transloco }}</legend>
                @for (o of s.roles; track o.id) {
                  @if (o.can_reject || r.reject_roles.includes(o.id)) {
                    <label><input type="checkbox" [checked]="r.reject_roles.includes(o.id)" (change)="toggle(r, 'reject_roles', o.id)" /> {{ o.name }} @if (!o.can_reject) { <span class="muted">({{ 'settings.orderFlow.noPermission' | transloco }})</span> }</label>
                  }
                }
                <p class="muted">{{ 'settings.orderFlow.rolesHint' | transloco }}</p>
              </fieldset>
              <erp-form-field [label]="'settings.orderFlow.prep' | transloco" [hint]="'settings.orderFlow.prepHint' | transloco">
                <erp-decimal-input [precision]="0" [value]="'' + r.prep_minutes" (valueChange)="set(r, { prep_minutes: +$event || 0 })" [ariaLabel]="'settings.orderFlow.prep' | transloco" />
              </erp-form-field>
              @if (r.accept === 'manual') {
                <erp-form-field [label]="'settings.orderFlow.alert' | transloco">
                  <erp-decimal-input [precision]="0" [value]="'' + r.alert_minutes" (valueChange)="set(r, { alert_minutes: +$event || 0 })" [ariaLabel]="'settings.orderFlow.alert' | transloco" />
                </erp-form-field>
              }
              @if (r.order_type !== 'foodpanda') {
              <label class="check"><input type="checkbox" [checked]="r.free_change" (change)="set(r, { free_change: $any($event.target).checked })" /> {{ 'settings.orderFlow.free' | transloco }}</label>
              } @else {
                <p class="muted">{{ 'settings.orderFlow.foodpandaHint' | transloco }}</p>
              }
            </div>
          </erp-card>
        }
      </div>
      <erp-card>
        <div class="stack two">
          <erp-form-field [label]="'settings.orderFlow.rejectReasons' | transloco" [hint]="'settings.orderFlow.reasonsHint' | transloco">
            <textarea class="erp-control" rows="6" [value]="rejectText()" (input)="rejectText.set($any($event.target).value)" [attr.aria-label]="'settings.orderFlow.rejectReasons' | transloco"></textarea>
          </erp-form-field>
          <erp-form-field [label]="'settings.orderFlow.voidReasons' | transloco" [hint]="'settings.orderFlow.reasonsHint' | transloco">
            <textarea class="erp-control" rows="6" [value]="voidText()" (input)="voidText.set($any($event.target).value)" [attr.aria-label]="'settings.orderFlow.voidReasons' | transloco"></textarea>
          </erp-form-field>
        </div>
      </erp-card>
    } @else {
      <erp-skeleton />
    }
  `,
})
export class OrderFlowPage {
  private readonly api = inject(PosApi);
  private readonly ctx = inject(ContextStore);
  private readonly toast = inject(ToastService);
  private readonly t = translator('settings');

  protected readonly modes = ['auto', 'manual'] as const;
  protected readonly data = loadState<OrderSettings>();
  protected readonly v = signal<OrderSettings | null>(null);
  protected readonly rejectText = signal('');
  protected readonly voidText = signal('');
  protected readonly saving = signal(false);
  protected readonly problem = signal<ProblemDetails | null>(null);

  constructor() {
    effect(() => {
      if (this.ctx.companyId()) untracked(() => this.load());
    });
    effect(() => {
      const d = this.data.data();
      if (d) untracked(() => this.show(d));
    });
  }

  protected load(): void {
    this.v.set(null);
    this.data.run(this.api.orderSettings());
  }

  private show(d: OrderSettings): void {
    this.v.set(d);
    this.rejectText.set(d.reject_reasons.join('\n'));
    this.voidText.set(d.void_reasons.join('\n'));
  }

  protected set(r: OrderRule, change: Partial<OrderRule>): void {
    this.v.update((s) => s && { ...s, rules: s.rules.map((x) => (x.order_type === r.order_type ? { ...x, ...change } : x)) });
  }

  protected toggle(r: OrderRule, key: 'accept_roles' | 'reject_roles', id: string): void {
    this.set(r, { [key]: r[key].includes(id) ? r[key].filter((x) => x !== id) : [...r[key], id] });
  }

  protected save(): void {
    const s = this.v();
    if (!s || this.saving()) return;
    this.saving.set(true);
    this.problem.set(null);
    this.api.saveOrderSettings({ rules: s.rules, reject_reasons: reasonLines(this.rejectText()), void_reasons: reasonLines(this.voidText()) }).subscribe({
      next: (d) => {
        this.show(d);
        this.saving.set(false);
        this.toast.success(this.t()('settings.orderFlow.saved'));
      },
      error: (e: unknown) => {
        this.problem.set(toProblem(e));
        this.saving.set(false);
      },
    });
  }
}
