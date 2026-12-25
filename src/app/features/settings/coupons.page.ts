import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { translator } from '../../core/i18n/translator';
import { ToastService } from '../../core/notify/toast.service';
import { ButtonComponent, CardComponent, DecimalInputComponent, DialogComponent, FormFieldComponent, IconComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent } from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { formatMoney } from '../../shared/util/decimal';
import { loadState } from '../../shared/util/load';
import { Coupon, PosApi } from '../../pos/pos.api';

const blank = () => ({ id: '', code: '', name: '', kind: 'percent' as 'percent' | 'amount', value: '', min_bill: '', max_uses: '', valid_from: '', valid_to: '', is_active: true });

/**
 * Settings → Coupons (R5, ADR-0042): codes a cashier types at the till for a % or an amount off the bill, with a
 * minimum bill, a use limit and dates. A coupon is the discount right itself, so no supervisor is asked for it.
 */
@Component({
  selector: 'erp-coupons-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, ButtonComponent, CardComponent, DecimalInputComponent, DialogComponent, FormFieldComponent, IconComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent, DataGridComponent],
  styles: `
    .two { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: var(--sp-4); margin-top: var(--sp-4); }
    .kind { margin-top: var(--sp-4); }
    .kind p { margin: 0 0 6px; font-weight: 550; font-size: 13px; }
    .check { display: flex; gap: var(--sp-2); align-items: center; margin-top: var(--sp-4); }
    .foot { display: flex; justify-content: flex-end; gap: var(--sp-2); }
  `,
  template: `
    <erp-page-header [title]="'settings.coupons.title' | transloco" [subtitle]="'settings.coupons.subtitle' | transloco">
      <button erp-button variant="primary" type="button" data-new-coupon (click)="start()"><erp-icon name="plus" [size]="16" />{{ 'settings.coupons.add' | transloco }}</button>
    </erp-page-header>
    <erp-card [flush]="true">
      <div class="toolbar">
        <erp-input class="search" type="search" [(value)]="find" [placeholder]="'settings.coupons.search' | transloco" [ariaLabel]="'settings.coupons.search' | transloco" />
      </div>
      <erp-data-grid
        [columns]="columns()"
        [rows]="shown()"
        [loading]="list.loading()"
        [error]="list.error()"
        [emptyTitle]="'settings.coupons.empty' | transloco"
        (retry)="load()"
        (rowClick)="edit($event)"
      >
        <button grid-empty-action erp-button variant="primary" type="button" (click)="start()">{{ 'settings.coupons.add' | transloco }}</button>
      </erp-data-grid>
    </erp-card>

    <erp-dialog [title]="(v().id ? 'settings.coupons.edit' : 'settings.coupons.add') | transloco" [side]="true" width="460px" [(visible)]="open">
      <erp-form-field [label]="'settings.coupons.code' | transloco" [required]="true" [hint]="'settings.coupons.codeHint' | transloco">
          <erp-input [value]="v().code" (valueChange)="set('code', $event)" [ariaLabel]="'settings.coupons.code' | transloco" />
        </erp-form-field>
      <div class="two">
        <erp-form-field [label]="'settings.coupons.name' | transloco">
          <erp-input [value]="v().name" (valueChange)="set('name', $event)" [ariaLabel]="'settings.coupons.name' | transloco" />
        </erp-form-field>
      </div>
      <div class="kind">
        <p>{{ 'settings.coupons.kind' | transloco }}</p>
        <div class="seg" role="group" [attr.aria-label]="'settings.coupons.kind' | transloco">
          <button type="button" [attr.aria-pressed]="v().kind === 'percent'" (click)="set('kind', 'percent')">{{ 'settings.coupons.percent' | transloco }}</button>
          <button type="button" [attr.aria-pressed]="v().kind === 'amount'" (click)="set('kind', 'amount')">{{ 'settings.coupons.amount' | transloco }}</button>
        </div>
      </div>
      <div class="two">
        <erp-form-field [label]="'settings.coupons.value' | transloco" [required]="true">
          <erp-decimal-input [precision]="2" [suffix]="v().kind === 'percent' ? '%' : ''" [value]="v().value" (valueChange)="set('value', $event)" [ariaLabel]="'settings.coupons.value' | transloco" />
        </erp-form-field>
        <erp-form-field [label]="'settings.coupons.minBill' | transloco" [hint]="'settings.coupons.optional' | transloco">
          <erp-decimal-input [precision]="2" [value]="v().min_bill" (valueChange)="set('min_bill', $event)" [ariaLabel]="'settings.coupons.minBill' | transloco" />
        </erp-form-field>
        <erp-form-field [label]="'settings.coupons.from' | transloco" [hint]="'settings.coupons.optional' | transloco">
          <erp-input type="date" [value]="v().valid_from" (valueChange)="set('valid_from', $event)" [ariaLabel]="'settings.coupons.from' | transloco" />
        </erp-form-field>
        <erp-form-field [label]="'settings.coupons.to' | transloco" [hint]="'settings.coupons.optional' | transloco">
          <erp-input type="date" [value]="v().valid_to" (valueChange)="set('valid_to', $event)" [ariaLabel]="'settings.coupons.to' | transloco" />
        </erp-form-field>
        <erp-form-field [label]="'settings.coupons.maxUses' | transloco" [hint]="'settings.coupons.optional' | transloco">
          <erp-decimal-input [precision]="0" [value]="v().max_uses" (valueChange)="set('max_uses', $event)" [ariaLabel]="'settings.coupons.maxUses' | transloco" />
        </erp-form-field>
      </div>
      <label class="check"><input type="checkbox" [checked]="v().is_active" (change)="set('is_active', $any($event.target).checked)" /> {{ 'settings.coupons.active' | transloco }}</label>
      <erp-problem-note [problem]="saveError()" />
      <div dialog-footer class="foot">
        <button erp-button type="button" (click)="open.set(false)">{{ 'common.cancel' | transloco }}</button>
        <button erp-button variant="primary" type="button" data-save-coupon [loading]="saving()" [disabled]="!v().code.trim() || !v().value" (click)="save()">{{ 'common.save' | transloco }}</button>
      </div>
    </erp-dialog>
  `,
})
export class CouponsPage {
  private readonly api = inject(PosApi);
  private readonly ctx = inject(ContextStore);
  private readonly toast = inject(ToastService);
  private readonly t = translator('settings');

  protected readonly open = signal(false);
  protected readonly find = signal('');
  protected readonly shown = computed(() => {
    const q = this.find().trim().toLowerCase();
    return (this.list.data() ?? []).filter((c) => !q || `${c.code} ${c.name}`.toLowerCase().includes(q));
  });
  protected readonly list = loadState<Coupon[]>();
  protected readonly v = signal(blank());
  protected readonly saving = signal(false);
  protected readonly saveError = signal<ProblemDetails | null>(null);

  protected readonly columns = computed<GridColumn<Coupon>[]>(() => {
    const t = this.t();
    return [
      { field: 'code', header: t('settings.coupons.code'), width: '140px' },
      { field: 'name', header: t('settings.coupons.name') },
      { field: 'value', header: t('settings.coupons.value'), width: '120px', format: (c) => (c.kind === 'percent' ? `${Number(c.value)}%` : formatMoney(c.value)) },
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

  protected start(): void {
    this.saveError.set(null);
    this.v.set(blank());
    this.open.set(true);
  }

  protected edit(c: Coupon): void {
    this.saveError.set(null);
    this.open.set(true);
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
        this.open.set(false);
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
