import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { translator } from '../../core/i18n/translator';
import { ToastService } from '../../core/notify/toast.service';
import { ButtonComponent, CardComponent, DecimalInputComponent, FormFieldComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent } from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { loadState } from '../../shared/util/load';
import { Coupon, PosApi } from '../../pos/pos.api';
import { SETTINGS_FORM_STYLES } from './settings-shared';

const blank = () => ({ id: '', code: '', name: '', kind: 'percent' as 'percent' | 'amount', value: '', min_bill: '', max_uses: '', valid_from: '', valid_to: '', is_active: true });

/**
 * Settings → Coupons (R5, ADR-0042): codes a cashier types at the till for a % or an amount off the bill, with a
 * minimum bill, a use limit and dates. A coupon is the discount right itself, so no supervisor is asked for it.
 */
@Component({
  selector: 'erp-coupons-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, ButtonComponent, CardComponent, DecimalInputComponent, FormFieldComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent, DataGridComponent],
  styles: [
    SETTINGS_FORM_STYLES,
    `.table-actions { display: flex; gap: var(--sp-2); justify-content: flex-end; margin-top: var(--sp-3); }
     .kind { display: inline-flex; gap: var(--sp-3); align-items: center; }`,
  ],
  template: `
    <erp-page-header [title]="'settings.coupons.title' | transloco" [subtitle]="'settings.coupons.subtitle' | transloco" />
    <div class="doc-stack">
      <erp-card [title]="(v().id ? 'settings.coupons.edit' : 'settings.coupons.add') | transloco">
        <div class="doc-head">
          <erp-form-field [label]="'settings.coupons.code' | transloco" [required]="true" [hint]="'settings.coupons.codeHint' | transloco">
            <erp-input [value]="v().code" (valueChange)="set('code', $event)" [ariaLabel]="'settings.coupons.code' | transloco" />
          </erp-form-field>
          <erp-form-field [label]="'settings.coupons.name' | transloco">
            <erp-input [value]="v().name" (valueChange)="set('name', $event)" [ariaLabel]="'settings.coupons.name' | transloco" />
          </erp-form-field>
          <erp-form-field [label]="'settings.coupons.kind' | transloco">
            <span class="kind">
              <label><input type="radio" name="ckind" [checked]="v().kind === 'percent'" (change)="set('kind', 'percent')" /> {{ 'settings.coupons.percent' | transloco }}</label>
              <label><input type="radio" name="ckind" [checked]="v().kind === 'amount'" (change)="set('kind', 'amount')" /> {{ 'settings.coupons.amount' | transloco }}</label>
            </span>
          </erp-form-field>
          <erp-form-field [label]="'settings.coupons.value' | transloco" [required]="true">
            <erp-decimal-input [precision]="2" [value]="v().value" (valueChange)="set('value', $event)" [ariaLabel]="'settings.coupons.value' | transloco" />
          </erp-form-field>
          <erp-form-field [label]="'settings.coupons.minBill' | transloco" [hint]="'settings.coupons.optional' | transloco">
            <erp-decimal-input [precision]="2" [value]="v().min_bill" (valueChange)="set('min_bill', $event)" [ariaLabel]="'settings.coupons.minBill' | transloco" />
          </erp-form-field>
          <erp-form-field [label]="'settings.coupons.maxUses' | transloco" [hint]="'settings.coupons.optional' | transloco">
            <erp-decimal-input [precision]="0" [value]="v().max_uses" (valueChange)="set('max_uses', $event)" [ariaLabel]="'settings.coupons.maxUses' | transloco" />
          </erp-form-field>
          <erp-form-field [label]="'settings.coupons.from' | transloco" [hint]="'settings.coupons.optional' | transloco">
            <input class="date" type="date" [value]="v().valid_from" (change)="set('valid_from', $any($event.target).value)" [attr.aria-label]="'settings.coupons.from' | transloco" />
          </erp-form-field>
          <erp-form-field [label]="'settings.coupons.to' | transloco" [hint]="'settings.coupons.optional' | transloco">
            <input class="date" type="date" [value]="v().valid_to" (change)="set('valid_to', $any($event.target).value)" [attr.aria-label]="'settings.coupons.to' | transloco" />
          </erp-form-field>
          <label class="check">
            <input type="checkbox" [checked]="v().is_active" (change)="set('is_active', $any($event.target).checked)" />
            {{ 'settings.coupons.active' | transloco }}
          </label>
        </div>
        <erp-problem-note [problem]="saveError()" />
        <div class="table-actions">
          @if (v().id) {
            <button erp-button type="button" (click)="v.set(blank())">{{ 'common.cancel' | transloco }}</button>
          }
          <button erp-button variant="primary" type="button" [disabled]="saving() || !v().code.trim() || !v().value" (click)="save()">
            {{ (v().id ? 'common.save' : 'settings.coupons.add') | transloco }}
          </button>
        </div>
      </erp-card>
      <erp-card [flush]="true">
        <erp-data-grid
          [columns]="columns()"
          [rows]="list.data() ?? []"
          [loading]="list.loading()"
          [error]="list.error()"
          [emptyTitle]="'settings.coupons.empty' | transloco"
          (retry)="load()"
          (rowClick)="edit($event)"
        />
      </erp-card>
    </div>
  `,
})
export class CouponsPage {
  private readonly api = inject(PosApi);
  private readonly ctx = inject(ContextStore);
  private readonly toast = inject(ToastService);
  private readonly t = translator('settings');

  protected readonly blank = blank;
  protected readonly list = loadState<Coupon[]>();
  protected readonly v = signal(blank());
  protected readonly saving = signal(false);
  protected readonly saveError = signal<ProblemDetails | null>(null);

  protected readonly columns = computed<GridColumn<Coupon>[]>(() => {
    const t = this.t();
    return [
      { field: 'code', header: t('settings.coupons.code'), width: '140px' },
      { field: 'name', header: t('settings.coupons.name') },
      { field: 'value', header: t('settings.coupons.value'), width: '120px', format: (c) => (c.kind === 'percent' ? `${Number(c.value)}%` : String(Number(c.value))) },
      { field: 'uses', header: t('settings.coupons.uses'), width: '110px', format: (c) => (c.max_uses ? `${c.uses} / ${c.max_uses}` : String(c.uses)) },
      { field: 'valid_to', header: t('settings.coupons.to'), width: '130px', format: (c) => c.valid_to ?? '—' },
      {
        field: 'is_active',
        header: t('settings.field.status'),
        width: '120px',
        type: 'badge',
        format: (c) => t(c.is_active ? 'settings.registers.active' : 'settings.registers.inactive'),
        tone: (c) => (c.is_active ? 'success' : 'neutral'),
      },
    ];
  });

  constructor() {
    effect(() => {
      if (this.ctx.companyId()) untracked(() => this.load());
    });
  }

  protected load(): void {
    this.list.run(this.api.coupons());
  }

  protected set<K extends keyof ReturnType<typeof blank>>(key: K, value: ReturnType<typeof blank>[K]): void {
    this.v.update((v) => ({ ...v, [key]: value }));
  }

  protected edit(c: Coupon): void {
    this.saveError.set(null);
    this.v.set({
      id: c.id,
      code: c.code,
      name: c.name,
      kind: c.kind as 'percent' | 'amount',
      value: c.value,
      min_bill: c.min_bill ?? '',
      max_uses: c.max_uses ? String(c.max_uses) : '',
      valid_from: c.valid_from ?? '',
      valid_to: c.valid_to ?? '',
      is_active: c.is_active,
    });
  }

  protected save(): void {
    const { id, ...f } = this.v();
    if (this.saving() || !f.code.trim() || !f.value) return;
    this.saving.set(true);
    this.saveError.set(null);
    const body = {
      code: f.code.trim(),
      name: f.name.trim(),
      kind: f.kind,
      value: f.value,
      min_bill: f.min_bill || null,
      max_uses: f.max_uses ? Number(f.max_uses) : null,
      valid_from: f.valid_from,
      valid_to: f.valid_to,
      is_active: f.is_active,
    } as unknown as Parameters<PosApi['saveCoupon']>[1];
    this.api.saveCoupon(id || null, body).subscribe({
      next: (c) => {
        this.toast.success(this.t()('settings.coupons.saved', { code: c.code }));
        this.v.set(blank());
        this.saving.set(false);
        this.load();
      },
      error: (e: unknown) => {
        this.saveError.set(toProblem(e));
        this.saving.set(false);
      },
    });
  }
}
