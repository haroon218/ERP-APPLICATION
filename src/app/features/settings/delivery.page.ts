import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { translator } from '../../core/i18n/translator';
import { ToastService } from '../../core/notify/toast.service';
import { ButtonComponent, CardComponent, DialogComponent, IconComponent, DecimalInputComponent, FormFieldComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent } from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { formatMoney } from '../../shared/util/decimal';
import { loadState } from '../../shared/util/load';
import { DeliveryZone, PosApi, Rider } from '../../pos/pos.api';
import { SETTINGS_FORM_STYLES } from './settings-shared';

const blankZone = () => ({ id: '', name: '', charge: '', free_above: '', is_active: true });
const blankRider = () => ({ id: '', name: '', phone: '', is_active: true });

/**
 * Settings → Delivery (R3, ADR-0040): the areas a restaurant delivers to, each with its delivery
 * charge (a service item sold at the charge; free from an order amount), and the riders.
 */
@Component({
  selector: 'erp-delivery-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, ButtonComponent, CardComponent, DialogComponent, IconComponent, DecimalInputComponent, FormFieldComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent, DataGridComponent],
  styles: [SETTINGS_FORM_STYLES, `.stack { display: grid; gap: var(--sp-4); } .check { margin-top: 0; }`],
  template: `
    <erp-page-header [title]="'settings.delivery.title' | transloco" [subtitle]="'settings.delivery.subtitle' | transloco" />
    <div class="doc-stack">
      <erp-card [flush]="true" [title]="'settings.delivery.zones' | transloco">
        <button card-actions erp-button size="sm" type="button" (click)="addZone()"><erp-icon name="plus" [size]="14" /> {{ 'settings.delivery.addZone' | transloco }}</button>
        <erp-data-grid
          [columns]="zoneColumns()"
          [rows]="zones.data() ?? []"
          [loading]="zones.loading()"
          [error]="zones.error()"
          [emptyTitle]="'settings.delivery.noZones' | transloco"
          (retry)="load()"
          (rowClick)="editZone($event)"
        />
      </erp-card>

      <erp-card [flush]="true" [title]="'settings.delivery.riders' | transloco">
        <button card-actions erp-button size="sm" type="button" (click)="addRider()"><erp-icon name="plus" [size]="14" /> {{ 'settings.delivery.addRider' | transloco }}</button>
        <erp-data-grid
          [columns]="riderColumns()"
          [rows]="riders.data() ?? []"
          [loading]="riders.loading()"
          [error]="riders.error()"
          [emptyTitle]="'settings.delivery.noRiders' | transloco"
          (retry)="load()"
          (rowClick)="editRider($event)"
        />
      </erp-card>
    </div>
    <erp-dialog [side]="true" width="420px" [visible]="open() === 'Zone'" (visibleChange)="!$event && open.set('')" [title]="(z().id ? 'settings.delivery.editZone' : 'settings.delivery.addZone') | transloco">
        <div class="stack">
          <erp-form-field [label]="'settings.delivery.zone' | transloco" [required]="true" [hint]="'settings.delivery.zoneHint' | transloco">
            <erp-input [value]="z().name" (valueChange)="setZ('name', $event)" [ariaLabel]="'settings.delivery.zone' | transloco" />
          </erp-form-field>
          <erp-form-field [label]="'settings.delivery.charge' | transloco">
            <erp-decimal-input [precision]="2" [value]="z().charge" (valueChange)="setZ('charge', $event)" [ariaLabel]="'settings.delivery.charge' | transloco" />
          </erp-form-field>
          <erp-form-field [label]="'settings.delivery.freeAbove' | transloco" [hint]="'settings.delivery.freeAboveHint' | transloco">
            <erp-decimal-input [precision]="2" [value]="z().free_above" (valueChange)="setZ('free_above', $event)" [ariaLabel]="'settings.delivery.freeAbove' | transloco" />
          </erp-form-field>
          <label class="check">
            <input type="checkbox" [checked]="z().is_active" (change)="setZ('is_active', $any($event.target).checked)" />
            {{ 'settings.delivery.active' | transloco }}
          </label>
        </div>
        <erp-problem-note [problem]="zoneError()" />
        <ng-container dialog-footer>
          <button erp-button type="button" (click)="open.set('')">{{ 'common.cancel' | transloco }}</button>
          <button erp-button variant="primary" type="button" [disabled]="saving() || !z().name.trim()" (click)="saveZone()">{{ 'common.save' | transloco }}</button>
        </ng-container>
      </erp-dialog>
      <erp-dialog [side]="true" width="420px" [visible]="open() === 'Rider'" (visibleChange)="!$event && open.set('')" [title]="(r().id ? 'settings.delivery.editRider' : 'settings.delivery.addRider') | transloco">
        <div class="stack">
          <erp-form-field [label]="'settings.delivery.rider' | transloco" [required]="true">
            <erp-input [value]="r().name" (valueChange)="setR('name', $event)" [ariaLabel]="'settings.delivery.rider' | transloco" />
          </erp-form-field>
          <erp-form-field [label]="'settings.delivery.phone' | transloco">
            <erp-input [value]="r().phone" (valueChange)="setR('phone', $event)" [ariaLabel]="'settings.delivery.phone' | transloco" />
          </erp-form-field>
          <label class="check">
            <input type="checkbox" [checked]="r().is_active" (change)="setR('is_active', $any($event.target).checked)" />
            {{ 'settings.delivery.active' | transloco }}
          </label>
        </div>
        <erp-problem-note [problem]="riderError()" />
        <ng-container dialog-footer>
          <button erp-button type="button" (click)="open.set('')">{{ 'common.cancel' | transloco }}</button>
          <button erp-button variant="primary" type="button" [disabled]="saving() || !r().name.trim()" (click)="saveRider()">{{ 'common.save' | transloco }}</button>
        </ng-container>
      </erp-dialog>
  `,
})
export class DeliveryPage {
  private readonly api = inject(PosApi);
  private readonly ctx = inject(ContextStore);
  private readonly toast = inject(ToastService);
  private readonly t = translator('settings');

  protected readonly open = signal<'' | 'Zone' | 'Rider'>('');
  protected readonly zones = loadState<DeliveryZone[]>();
  protected readonly riders = loadState<Rider[]>();
  protected readonly z = signal(blankZone());
  protected readonly r = signal(blankRider());
  protected readonly saving = signal(false);
  protected readonly zoneError = signal<ProblemDetails | null>(null);
  protected readonly riderError = signal<ProblemDetails | null>(null);

  protected readonly zoneColumns = computed<GridColumn<DeliveryZone>[]>(() => {
    const t = this.t();
    return [
      { field: 'name', header: t('settings.delivery.zone') },
      { field: 'charge', header: t('settings.delivery.charge'), width: '140px', format: (z) => formatMoney(z.charge) },
      { field: 'free_above', header: t('settings.delivery.freeAbove'), width: '160px', format: (z) => (z.free_above ? formatMoney(z.free_above) : '—') },
      { field: 'item_code', header: t('settings.delivery.item'), width: '140px' },
      { field: 'is_active', header: t('settings.field.status'), width: '120px', type: 'badge', format: (z) => t(z.is_active ? 'settings.registers.active' : 'settings.registers.inactive'), tone: (z) => (z.is_active ? 'success' : 'neutral') },
    ];
  });

  protected readonly riderColumns = computed<GridColumn<Rider>[]>(() => {
    const t = this.t();
    return [
      { field: 'name', header: t('settings.delivery.rider') },
      { field: 'phone', header: t('settings.delivery.phone'), width: '160px' },
      { field: 'out', header: t('settings.delivery.out'), width: '120px' },
      { field: 'cash_due', header: t('settings.delivery.cashDue'), width: '160px', format: (r) => formatMoney(r.cash_due) },
      { field: 'is_active', header: t('settings.field.status'), width: '120px', type: 'badge', format: (r) => t(r.is_active ? 'settings.registers.active' : 'settings.registers.inactive'), tone: (r) => (r.is_active ? 'success' : 'neutral') },
    ];
  });

  constructor() {
    effect(() => {
      if (this.ctx.companyId()) untracked(() => this.load());
    });
  }

  protected load(): void {
    this.zones.run(this.api.zones());
    this.riders.run(this.api.riders());
  }

  protected setZ<K extends keyof ReturnType<typeof blankZone>>(key: K, value: ReturnType<typeof blankZone>[K]): void {
    this.z.update((v) => ({ ...v, [key]: value }));
  }

  protected setR<K extends keyof ReturnType<typeof blankRider>>(key: K, value: ReturnType<typeof blankRider>[K]): void {
    this.r.update((v) => ({ ...v, [key]: value }));
  }

  protected addZone(): void {
    this.zoneError.set(null);
    this.z.set(blankZone());
    this.open.set('Zone');
  }

  protected addRider(): void {
    this.riderError.set(null);
    this.r.set(blankRider());
    this.open.set('Rider');
  }

  protected editZone(z: DeliveryZone): void {
    this.open.set('Zone');
    this.zoneError.set(null);
    this.z.set({ id: z.id, name: z.name, charge: z.charge, free_above: z.free_above ?? '', is_active: z.is_active });
  }

  protected editRider(r: Rider): void {
    this.open.set('Rider');
    this.riderError.set(null);
    this.r.set({ id: r.id, name: r.name, phone: r.phone, is_active: r.is_active });
  }

  protected saveZone(): void {
    const { id, name, charge, free_above, is_active } = this.z();
    if (this.saving() || !name.trim()) return;
    this.saving.set(true);
    this.zoneError.set(null);
    this.api.saveZone(id || null, { name: name.trim(), charge: charge || '0', free_above: free_above || null, is_active }).subscribe({
      next: (z) => {
        this.toast.success(this.t()('settings.delivery.zoneSaved', { name: z.name }));
        this.open.set('');
        this.saving.set(false);
        this.load();
      },
      error: (e: unknown) => {
        this.zoneError.set(toProblem(e));
        this.saving.set(false);
      },
    });
  }

  protected saveRider(): void {
    const { id, name, phone, is_active } = this.r();
    if (this.saving() || !name.trim()) return;
    this.saving.set(true);
    this.riderError.set(null);
    this.api.saveRider(id || null, { name: name.trim(), phone: phone.trim() || undefined, is_active }).subscribe({
      next: (r) => {
        this.toast.success(this.t()('settings.delivery.riderSaved', { name: r.name }));
        this.open.set('');
        this.saving.set(false);
        this.load();
      },
      error: (e: unknown) => {
        this.riderError.set(toProblem(e));
        this.saving.set(false);
      },
    });
  }
}
