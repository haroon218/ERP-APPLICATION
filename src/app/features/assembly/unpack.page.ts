import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal, viewChild } from '@angular/core';
import { forkJoin, map, of } from 'rxjs';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, fieldErrors, toProblem } from '../../core/errors/problem';
import { newIdempotencyKey } from '../../core/http/interceptors';
import { ToastService } from '../../core/notify/toast.service';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import { ItemRef, LookupApi, Warehouse, itemDetail, itemLabel, warehouseOptionsFor } from '../../shared/data/lookup.api';
import {
  AutocompleteComponent,
  ButtonComponent,
  CardComponent,
  DecimalInputComponent,
  ErrorStateComponent,
  FormFieldComponent,
  InputComponent,
  PageHeaderComponent,
  SelectComponent,
  SkeletonComponent,
} from '../../shared/ui';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import { dec } from '../../shared/util/decimal';
import { trimZeros } from '../../shared/util/doc-lines';
import { rfc3339 } from '../../shared/util/dates';
import { today } from '../../shared/util/load';
import { ItemsApi } from '../items/items.api';
import { AssemblyApi, TransformResult, UnpackRequest } from './assembly.api';

export type LaborChoice = 'company' | 'loss' | 'spread';

/** POST /mfg/unpacks body. "company" leaves labor_mode out so the company setting applies. */
export function unpackBody(warehouseId: string, date: string, kit: ItemRef, qty: string, labor: LaborChoice, notes: string): UnpackRequest {
  return {
    warehouse_id: warehouseId,
    date: rfc3339(date),
    item_id: kit.id,
    qty,
    labor_mode: labor === 'company' ? undefined : labor,
    notes: notes.trim() || undefined,
  };
}

/** What an unpack gave back, for the summary card. */
export interface UnpackSummary {
  docNo: string;
  kitCost: string;
  backInStock: string;
  loss: string;
  lines: { name: string; qty: string; cost: string }[];
}

export function unpackSummary(res: TransformResult, names: Record<string, string>): UnpackSummary {
  return {
    docNo: res.doc_no,
    kitCost: res.input_cost,
    backInStock: res.output_cost,
    loss: res.loss_cost,
    lines: res.outputs.map((o) => ({ name: names[o.item_id] ?? o.item_id, qty: trimZeros(o.qty), cost: o.cost })),
  };
}

/**
 * Unpack: open a kit and put its components back in stock (Scenario 5). The kit's cost is shared out in
 * the proportions of the assembly that made it; the labor share is a loss or is spread onto the parts.
 */
@Component({
  selector: 'erp-unpack-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    MoneyPipe,
    AutocompleteComponent,
    ButtonComponent,
    CardComponent,
    DecimalInputComponent,
    ErrorStateComponent,
    FormFieldComponent,
    InputComponent,
    PageHeaderComponent,
    SelectComponent,
    SkeletonComponent,
  ],
  template: `
    <erp-page-header title="Unpack" subtitle="Open a kit or gift set and put its parts back in stock. Its cost goes back to the parts.">
      <button erp-button type="button" (click)="reset()">New <kbd>Alt N</kbd></button>
      <button erp-button variant="primary" type="button" [loading]="saving()" (click)="save()">Unpack <kbd>Ctrl S</kbd></button>
    </erp-page-header>

    @if (mastersError(); as err) {
      <erp-error-state [problem]="err" (retry)="loadMasters()" />
    } @else if (!ready()) {
      <erp-card><erp-skeleton [lines]="5" height="36px" /></erp-card>
    } @else {
      <div class="doc-stack">
        @if (saveError(); as p) {
          <div class="note note-danger" role="alert">
            <strong>{{ p.title }}</strong>
            @if (p.detail) {
              <span>{{ p.detail }}</span>
            }
            @if (p.fix) {
              <span>{{ p.fix }}</span>
            }
          </div>
        }
        <erp-card title="Kit to open">
          <div class="doc-head">
            <erp-form-field label="Kit" [required]="true" [error]="errors()['item_id']">
              <erp-autocomplete #kitBox [search]="searchKits" [display]="itemLabel" [detail]="itemDetail" [(selected)]="kit" [invalid]="!!errors()['item_id']" placeholder="Type the kit name or scan it" ariaLabel="Kit" />
            </erp-form-field>
            <erp-form-field label="How many" [required]="true" [error]="errors()['qty']">
              <erp-decimal-input [(value)]="qty" [precision]="kit()?.base_uom_precision ?? 0" [invalid]="!!errors()['qty']" ariaLabel="How many" />
            </erp-form-field>
            <erp-form-field label="Warehouse" [required]="true" [error]="errors()['warehouse_id']">
              <erp-select [options]="warehouseOptions()" [(value)]="warehouseId" ariaLabel="Warehouse" />
            </erp-form-field>
            <erp-form-field label="Date" [required]="true">
              <erp-input type="date" [(value)]="docDate" ariaLabel="Date" />
            </erp-form-field>
            <erp-form-field label="Labor and packing cost" hint="The part of the kit's cost that was work, not parts.">
              <erp-select [options]="laborOptions" [(value)]="labor" ariaLabel="Labor and packing cost" />
            </erp-form-field>
            <erp-form-field label="Note">
              <erp-input [(value)]="notes" ariaLabel="Note" />
            </erp-form-field>
          </div>
          @if (kit(); as k) {
            <p class="muted hint">
              @if (k.on_hand) {
                <span>{{ k.on_hand }} {{ k.base_uom_code }} in stock. </span>
              }
              The parts and their shares come from the assembly that made this kit.
            </p>
          }
        </erp-card>

        @if (summary(); as s) {
          <erp-card [title]="'Unpacked: ' + s.docNo">
            <table class="erp-table">
              <thead>
                <tr>
                  <th>Back in stock</th>
                  <th class="num">Qty</th>
                  <th class="num">Cost</th>
                </tr>
              </thead>
              <tbody>
                @for (l of s.lines; track $index) {
                  <tr>
                    <td>{{ l.name }}</td>
                    <td class="num">{{ l.qty }}</td>
                    <td class="num">{{ l.cost | money }}</td>
                  </tr>
                }
              </tbody>
            </table>
            <dl class="totals">
              <dt>Kit cost</dt>
              <dd>{{ s.kitCost | money }}</dd>
              <dt>Parts back in stock</dt>
              <dd>{{ s.backInStock | money }}</dd>
              @if (hasLoss()) {
                <dt>Loss on unpack</dt>
                <dd>{{ s.loss | money }}</dd>
              }
            </dl>
          </erp-card>
        }
      </div>
    }
  `,
  styles: `
    .hint {
      margin: var(--sp-3) 0 0;
      font-size: 13px;
    }
    .totals {
      max-width: 360px;
      margin: var(--sp-3) 0 0 auto;
    }
  `,
})
export class UnpackPage {
  private readonly api = inject(AssemblyApi);
  private readonly items = inject(ItemsApi);
  protected readonly lookups = inject(LookupApi);
  private readonly ctx = inject(ContextStore);
  private readonly toast = inject(ToastService);

  protected readonly itemLabel = itemLabel;
  protected readonly itemDetail = itemDetail;
  protected readonly searchKits = (q: string) => this.lookups.searchItems(q, { type: 'kit' });
  protected readonly laborOptions = [
    { value: 'company' as const, label: 'Company setting' },
    { value: 'loss' as const, label: 'Book as a loss' },
    { value: 'spread' as const, label: 'Spread onto the parts' },
  ];

  private readonly warehouses = signal<Warehouse[]>([]);
  protected readonly ready = signal(false);
  protected readonly mastersError = signal<ProblemDetails | null>(null);

  protected readonly kit = signal<ItemRef | null>(null);
  protected readonly qty = signal('1');
  protected readonly warehouseId = signal<string | null>(null);
  protected readonly docDate = signal(today());
  protected readonly labor = signal<LaborChoice | null>('company');
  protected readonly notes = signal('');

  protected readonly saving = signal(false);
  protected readonly saveError = signal<ProblemDetails | null>(null);
  protected readonly errors = signal<Record<string, string>>({});
  protected readonly summary = signal<UnpackSummary | null>(null);
  protected readonly hasLoss = computed(() => dec(this.summary()?.loss ?? '0').gt(0));
  private idempotencyKey = newIdempotencyKey();
  private readonly kitBox = viewChild<AutocompleteComponent<ItemRef>>('kitBox');

  protected readonly warehouseOptions = computed(() => warehouseOptionsFor(this.warehouses(), this.ctx.branchId()));

  constructor() {
    inject(ShortcutService).registerFor(inject(DestroyRef), [
      { combo: 'ctrl+s', description: 'Unpack the kit', handler: () => this.save() },
      { combo: 'alt+n', description: 'New unpack', handler: () => this.reset() },
    ]);
    this.loadMasters();
  }

  protected loadMasters(): void {
    this.mastersError.set(null);
    this.lookups.warehouses().subscribe({
      next: (w) => {
        this.warehouses.set(w);
        this.ready.set(true);
        if (!this.warehouseId()) this.warehouseId.set(this.warehouseOptions()[0]?.value ?? null);
        setTimeout(() => this.kitBox()?.focus());
      },
      error: (e: unknown) => {
        this.lookups.reset();
        this.mastersError.set(toProblem(e));
      },
    });
  }

  private validate(): Record<string, string> {
    const errors: Record<string, string> = {};
    if (!this.kit()) errors['item_id'] = 'Choose the kit you open.';
    if (this.qty() === '' || dec(this.qty()).lte(0)) errors['qty'] = 'Enter how many you open.';
    if (!this.warehouseId()) errors['warehouse_id'] = 'Choose the warehouse.';
    return errors;
  }

  protected save(): void {
    if (this.saving() || !this.ready()) return;
    const errors = this.validate();
    this.errors.set(errors);
    this.saveError.set(null);
    if (Object.keys(errors).length) {
      this.toast.warning('Cannot unpack yet', Object.values(errors)[0]);
      return;
    }
    const body = unpackBody(this.warehouseId()!, this.docDate(), this.kit()!, this.qty(), this.labor() ?? 'company', this.notes());
    this.saving.set(true);
    this.api.unpack(body, this.idempotencyKey).subscribe({
      next: (res) => {
        this.toast.success(`Unpack ${res.doc_no} saved`, 'The parts are back in stock.');
        this.showSummary(res);
        this.reset(false);
      },
      error: (e: unknown) => {
        const p = toProblem(e);
        if (p.status >= 400 && p.status < 500) this.idempotencyKey = newIdempotencyKey();
        this.saveError.set(p);
        this.errors.set(fieldErrors(p));
        this.saving.set(false);
      },
    });
  }

  /** Names the parts that came back; a part that cannot be loaded shows its id rather than hiding the summary. */
  private showSummary(res: TransformResult): void {
    const ids = [...new Set(res.outputs.map((o) => o.item_id))];
    const lookups = ids.map((id) => this.items.get(id).pipe(map((it) => [id, it.name] as const)));
    (lookups.length ? forkJoin(lookups) : of([] as (readonly [string, string])[])).subscribe({
      next: (pairs) => this.summary.set(unpackSummary(res, Object.fromEntries(pairs))),
      error: () => this.summary.set(unpackSummary(res, {})),
    });
  }

  protected reset(clearSummary = true): void {
    this.idempotencyKey = newIdempotencyKey();
    this.kit.set(null);
    this.qty.set('1');
    this.notes.set('');
    this.errors.set({});
    this.saveError.set(null);
    this.saving.set(false);
    if (clearSummary) this.summary.set(null);
    setTimeout(() => this.kitBox()?.focus());
  }
}
