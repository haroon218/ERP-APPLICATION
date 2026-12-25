import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { AuthStore } from '../../core/auth/auth.store';
import { toProblem } from '../../core/errors/problem';
import { ApiClient } from '../../core/http/api-client';
import { ToastService } from '../../core/notify/toast.service';
import { ButtonComponent, CardComponent, FormFieldComponent, InputComponent, SelectComponent } from '../../shared/ui';
import { ItemDetail, ItemsApi } from './items.api';
import { Barcode } from './stock-setup';

/**
 * Item → Brand and barcodes (C5). The brand is chosen from the company's brands (a new one is added here). An
 * item can carry several barcodes: the maker's, your own label, one per pack size.
 */
@Component({
  selector: 'erp-item-brand-barcodes',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonComponent, CardComponent, FormFieldComponent, InputComponent, SelectComponent],
  template: `
    <erp-card title="Brand and barcodes">
      <div class="row">
        <erp-form-field label="Brand">
          <erp-select [options]="brandOptions()" [value]="item().brand_id ?? ''" (valueChange)="setBrand($event ?? '')" [disabled]="!canEdit || busy()" ariaLabel="Brand" />
        </erp-form-field>
        @if (canEdit) {
          <erp-form-field label="New brand"><erp-input [(value)]="newBrand" ariaLabel="New brand" (enter)="addBrand()" /></erp-form-field>
          <button erp-button type="button" data-add-brand [loading]="busy()" (click)="addBrand()">Add brand</button>
        }
      </div>
      <table class="erp-table" aria-label="Barcodes">
        <thead><tr><th>Barcode</th><th>Unit</th><th></th></tr></thead>
        <tbody>
          @for (b of barcodes(); track b.barcode) {
            <tr>
              <td>{{ b.barcode }}</td>
              <td>{{ b.uom || 'Base unit' }}</td>
              <td class="acts">@if (canEdit) {<button erp-button size="sm" variant="ghost" type="button" (click)="removeBarcode(b)">Remove</button>}</td>
            </tr>
          } @empty {
            <tr><td colspan="3" class="muted">No barcode. The item is found by its code or name.</td></tr>
          }
        </tbody>
      </table>
      @if (canEdit) {
        <div class="row">
          <erp-form-field label="Another barcode" hint="Scan or type it."><erp-input [(value)]="code" ariaLabel="Another barcode" (enter)="addBarcode()" /></erp-form-field>
          <erp-form-field label="For unit"><erp-select [options]="unitOptions()" [(value)]="uom" ariaLabel="Barcode unit" /></erp-form-field>
          <button erp-button type="button" data-add-barcode [loading]="busy()" (click)="addBarcode()">Add barcode</button>
        </div>
      }
    </erp-card>
  `,
  styles: `
    .row { display: flex; gap: var(--sp-3); align-items: flex-start; flex-wrap: wrap; margin-block-end: var(--sp-3); }
    .row > button { margin-block-start: 24px; }
    .row > erp-form-field { flex: 0 1 240px; }
    table + .row { margin: var(--sp-4) 0 0; }
    .acts { text-align: end; }
  `,
})
export class BrandBarcodesCardComponent {
  private readonly api = inject(ApiClient);
  private readonly items = inject(ItemsApi);
  private readonly toast = inject(ToastService);
  protected readonly canEdit = inject(AuthStore).can('inventory.item.edit');

  readonly item = input.required<ItemDetail>();
  readonly changed = output<ItemDetail>();

  private readonly brands = signal<{ id: string; name: string }[]>([]);
  // ponytail: the item API cannot clear a brand (null means "leave as it is"), so "No brand" is offered only while none is set.
  protected readonly brandOptions = computed(() => [...(this.item().brand_id ? [] : [{ value: '', label: 'No brand' }]), ...this.brands().map((b) => ({ value: b.id, label: b.name }))]);
  protected readonly barcodes = signal<Barcode[]>([]);
  private readonly units = signal<string[]>([]);
  protected readonly unitOptions = computed(() => [{ value: '', label: 'Base unit' }, ...this.units().map((u) => ({ value: u, label: u }))]);
  protected readonly busy = signal(false);
  protected readonly newBrand = signal('');
  protected readonly code = signal('');
  protected readonly uom = signal<string | null>('');

  constructor() {
    this.loadBrands();
    effect(() => {
      const id = this.item().id;
      untracked(() => {
        this.loadBarcodes(id);
        this.items.units(id).subscribe({ next: (u) => this.units.set(u.map((x) => x.uom)), error: () => this.units.set([]) });
      });
    });
  }

  private loadBrands(): void {
    this.api.get<{ items: { id: string; name: string }[] | null }>('/inventory/brands', undefined, { silent: true }).subscribe({ next: (r) => this.brands.set(r.items ?? []), error: () => this.brands.set([]) });
  }

  private loadBarcodes(id: string): void {
    this.api.get<{ items: Barcode[] | null }>(`/inventory/items/${id}/barcodes`, undefined, { silent: true }).subscribe({ next: (r) => this.barcodes.set(r.items ?? []), error: () => this.barcodes.set([]) });
  }

  private fail = (e: unknown): void => {
    this.busy.set(false);
    this.toast.problem(toProblem(e));
  };

  protected setBrand(id: string): void {
    const it = this.item();
    if (!id || id === (it.brand_id ?? '')) return;
    this.busy.set(true);
    this.items.update(it.id, { version: it.version, brand_id: id }).subscribe({
      next: (saved) => {
        this.busy.set(false);
        this.changed.emit(saved);
        this.toast.success('Brand saved');
      },
      error: (e: unknown) => {
        this.changed.emit({ ...it });
        this.fail(e);
      },
    });
  }

  protected addBrand(): void {
    const name = this.newBrand().trim();
    if (!name) return;
    this.busy.set(true);
    this.api.post<{ id: string; name: string }>('/inventory/brands', { name }, { silent: true }).subscribe({
      next: (b) => {
        this.busy.set(false);
        this.newBrand.set('');
        this.brands.update((l) => [...l, b]);
        this.setBrand(b.id);
      },
      error: this.fail,
    });
  }

  protected addBarcode(): void {
    const barcode = this.code().trim();
    if (!barcode) return;
    this.busy.set(true);
    this.api.post<Barcode>(`/inventory/items/${this.item().id}/barcodes`, { barcode, kind: 'code128', ...(this.uom() ? { uom: this.uom() } : {}) }, { silent: true }).subscribe({
      next: () => {
        this.busy.set(false);
        this.code.set('');
        this.loadBarcodes(this.item().id);
      },
      error: this.fail,
    });
  }

  protected removeBarcode(b: Barcode): void {
    this.api.delete<void>(`/inventory/items/${this.item().id}/barcodes/${encodeURIComponent(b.barcode)}`, { silent: true }).subscribe({
      next: () => this.loadBarcodes(this.item().id),
      error: this.fail,
    });
  }
}
