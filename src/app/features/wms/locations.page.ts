import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { ToastService } from '../../core/notify/toast.service';
import { ItemRef, LookupApi, itemDetail, itemLabel } from '../../shared/data/lookup.api';
import { QtyPipe } from '../../shared/pipes/format.pipes';
import {
  AutocompleteComponent,
  ButtonComponent,
  CardComponent,
  DecimalInputComponent,
  EmptyStateComponent,
  FormFieldComponent,
  InputComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SelectComponent,
} from '../../shared/ui';
import { dec } from '../../shared/util/decimal';
import { submitState } from '../../shared/util/submit';
import { Bin, PutawayRule, ReplenishRule, WmsApi, WmsWarehouse } from './wms.api';

export const BIN_LEVELS = ['zone', 'aisle', 'rack', 'shelf', 'bin'];
/** Kinds of bin a person makes; the system bins (receiving, staging...) come from "Set up". */
export const BIN_TYPES = [
  { value: 'bulk', label: 'Bulk storage' },
  { value: 'pick', label: 'Picking shelf' },
  { value: 'reserve', label: 'Reserve' },
];
export const STRATEGIES = [
  { value: 'fixed_bin', label: 'Always this bin' },
  { value: 'by_category', label: 'Category goes to this area' },
  { value: 'consolidate', label: 'Where the item already is' },
  { value: 'nearest_empty', label: 'Nearest empty bin' },
];

/** Locations a new location of this level may sit inside (only higher levels). */
export function parentsFor(bins: Bin[], level: string): Bin[] {
  const li = BIN_LEVELS.indexOf(level);
  return bins.filter((b) => BIN_LEVELS.indexOf(b.level) < li);
}

/** What is wrong with a putaway rule before it is sent ('' = nothing). */
export function ruleProblem(r: { strategy: string; binId: string | null; categoryId: string | null }, bins: Bin[]): string {
  const bin = bins.find((b) => b.id === r.binId);
  if (r.strategy === 'fixed_bin' && bin?.level !== 'bin') return 'Choose the bin the goods always go to.';
  if (r.strategy === 'by_category' && (!r.categoryId || !bin)) return 'Choose the category and the area it goes to.';
  return '';
}

/** What is wrong with a refill rule ('' = nothing). */
export function refillProblem(r: { item: unknown; binId: string | null; min: string; max: string }): string {
  if (!r.item || !r.binId) return 'Choose the item and its picking shelf.';
  if (r.max === '' || dec(r.min || '0').lt(0) || !dec(r.max).gt(dec(r.min || '0'))) return 'The most must be more than the least.';
  return '';
}

/** Warehouse → Locations: the bins, where received goods go, and when picking shelves are refilled. */
@Component({
  selector: 'erp-wms-locations-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    QtyPipe,
    AutocompleteComponent,
    ButtonComponent,
    CardComponent,
    DecimalInputComponent,
    EmptyStateComponent,
    FormFieldComponent,
    InputComponent,
    PageHeaderComponent,
    ProblemNoteComponent,
    SelectComponent,
  ],
  template: `
    <erp-page-header title="Locations" subtitle="Bins, where received goods go, and when picking shelves are refilled">
      <erp-select [options]="wh.options()" [value]="wh.id()" (valueChange)="wh.choose($event)" ariaLabel="Warehouse" placeholder="Warehouse" />
    </erp-page-header>

    <div class="doc-stack">
      <erp-problem-note [problem]="submit.problem()" />

      <erp-card title="Locations" [flush]="true">
        @if (!bins().length) {
          <erp-empty-state title="No locations yet" message="Set up makes the receiving, checking, staging and damaged bins. Then add your own.">
            <button erp-button variant="primary" type="button" data-setup [disabled]="!wh.id()" [loading]="submit.saving()" (click)="setup()">Set up this warehouse</button>
          </erp-empty-state>
        } @else {
          <table class="erp-table" data-bins>
            <thead>
              <tr><th>Location</th><th>Level</th><th>Kind</th><th class="num">Holds up to</th><th class="num">Pick order</th></tr>
            </thead>
            <tbody>
              @for (b of bins(); track b.id) {
                <tr>
                  <td>{{ b.path }}</td>
                  <td>{{ b.level }}</td>
                  <td>{{ b.level === 'bin' ? b.bin_type : '' }}{{ b.frozen ? ' · being counted' : '' }}</td>
                  <td class="num">{{ b.capacity_qty ? (b.capacity_qty | qty) : '' }}</td>
                  <td class="num">{{ b.level === 'bin' && b.pick_sequence ? b.pick_sequence : '' }}</td>
                </tr>
              }
            </tbody>
          </table>
          <div class="pad row">
            <erp-form-field label="Level"><erp-select [options]="levelOptions" [(value)]="level" ariaLabel="Level" /></erp-form-field>
            <erp-form-field label="Inside">
              <erp-select [options]="parentOptions()" [(value)]="parentId" [clearable]="true" placeholder="Top of the warehouse" ariaLabel="Inside" />
            </erp-form-field>
            <erp-form-field label="Code" hint="As on the label, like A-01-03"><erp-input [(value)]="code" ariaLabel="Location code" /></erp-form-field>
            @if (level() === 'bin') {
              <erp-form-field label="Kind"><erp-select [options]="binTypes" [(value)]="binType" ariaLabel="Kind of bin" /></erp-form-field>
              <erp-form-field label="Holds up to" hint="Empty = no limit"><erp-decimal-input [precision]="6" [(value)]="capacity" ariaLabel="Capacity" /></erp-form-field>
            }
            <button erp-button variant="primary" type="button" data-add-bin [loading]="submit.saving()" (click)="addBin()">Add location</button>
          </div>
        }
      </erp-card>

      @if (bins().length) {
        <erp-card title="Where received goods go" [flush]="true">
          @if (!rules().length) {
            <erp-empty-state title="No rules" message="Without a rule, goods go where the item already is, else to the nearest empty bin." />
          } @else {
            <table class="erp-table" data-putaway-rules>
              <thead>
                <tr><th class="num">Order</th><th>For</th><th>Rule</th><th>Location</th></tr>
              </thead>
              <tbody>
                @for (r of rules(); track r.id) {
                  <tr>
                    <td class="num">{{ r.priority }}</td>
                    <td>{{ r.item_name || r.category_name || 'Everything' }}</td>
                    <td>{{ strategyLabel(r.strategy) }}</td>
                    <td>{{ r.bin_code }}</td>
                  </tr>
                }
              </tbody>
            </table>
          }
          <div class="pad row">
            <erp-form-field label="Rule"><erp-select [options]="strategies" [(value)]="strategy" ariaLabel="Putaway rule" /></erp-form-field>
            <erp-form-field label="Only this item" class="wide">
              <erp-autocomplete [search]="lookups.searchItems" [display]="itemLabel" [detail]="itemDetail" [(selected)]="ruleItem" placeholder="Any item" ariaLabel="Rule item" />
            </erp-form-field>
            <erp-form-field label="Only this category">
              <erp-select [options]="categoryOptions()" [(value)]="ruleCategory" [clearable]="true" placeholder="Any category" ariaLabel="Rule category" />
            </erp-form-field>
            @if (strategy() === 'fixed_bin' || strategy() === 'by_category') {
              <erp-form-field [label]="strategy() === 'fixed_bin' ? 'Bin' : 'Area'">
                <erp-select [options]="ruleBinOptions()" [(value)]="ruleBin" ariaLabel="Rule location" placeholder="Choose" />
              </erp-form-field>
            }
            <erp-form-field label="Order" hint="Lower is tried first"><erp-input [(value)]="priority" ariaLabel="Rule order" /></erp-form-field>
            <button erp-button variant="primary" type="button" data-add-rule [loading]="submit.saving()" (click)="addRule()">Add rule</button>
          </div>
        </erp-card>

        <erp-card title="Refill of picking shelves" [flush]="true">
          @if (!refills().length) {
            <erp-empty-state title="No refill rules" message="Set the least and the most an item may have on its picking shelf." />
          } @else {
            <table class="erp-table" data-refills>
              <thead>
                <tr><th>Item</th><th>Picking shelf</th><th class="num">Least</th><th class="num">Most</th><th class="num">There now</th></tr>
              </thead>
              <tbody>
                @for (r of refills(); track r.item_id + r.pick_bin_id) {
                  <tr [class.low]="isLow(r)">
                    <td>{{ r.item_name }} <span class="muted">{{ r.item_code }}</span></td>
                    <td>{{ r.bin_code }}</td>
                    <td class="num">{{ r.min_qty | qty }}</td>
                    <td class="num">{{ r.max_qty | qty }}</td>
                    <td class="num">{{ r.qty | qty }}</td>
                  </tr>
                }
              </tbody>
            </table>
          }
          <div class="pad row">
            <erp-form-field label="Item" class="wide">
              <erp-autocomplete [search]="lookups.searchItems" [display]="itemLabel" [detail]="itemDetail" [(selected)]="refillItem" placeholder="Type an item" ariaLabel="Refill item" />
            </erp-form-field>
            <erp-form-field label="Picking shelf"><erp-select [options]="pickBinOptions()" [(value)]="refillBin" placeholder="Choose" ariaLabel="Picking shelf" /></erp-form-field>
            <erp-form-field label="Least"><erp-decimal-input [precision]="6" [(value)]="min" ariaLabel="Least" /></erp-form-field>
            <erp-form-field label="Most"><erp-decimal-input [precision]="6" [(value)]="max" ariaLabel="Most" /></erp-form-field>
            <button erp-button variant="primary" type="button" data-save-refill [loading]="submit.saving()" (click)="saveRefill()">Save</button>
            <button erp-button type="button" data-run-refill [disabled]="!refills().length" [loading]="submit.saving()" (click)="runRefill()">Make refill tasks</button>
            @if (madeTasks() !== null) {
              <span class="muted" data-refill-made>{{ madeTasks() }} task(s) made. <a routerLink="/warehouse/tasks">Open tasks</a></span>
            }
          </div>
        </erp-card>
      }
    </div>
  `,
  styles: `
    .pad {
      padding: var(--sp-3) var(--sp-4);
    }
    .row {
      display: flex;
      flex-wrap: wrap;
      gap: var(--sp-3);
      align-items: flex-end;
    }
    .wide {
      min-width: 260px;
    }
    .muted {
      color: var(--text-muted);
    }
    .low td {
      color: var(--danger, #b42318);
    }
  `,
})
export class WmsLocationsPage {
  private readonly api = inject(WmsApi);
  private readonly toast = inject(ToastService);
  protected readonly lookups = inject(LookupApi);
  protected readonly wh = inject(WmsWarehouse);
  protected readonly itemLabel = itemLabel;
  protected readonly itemDetail = itemDetail;
  protected readonly submit = submitState();

  protected readonly levelOptions = BIN_LEVELS.map((l) => ({ value: l, label: l[0].toUpperCase() + l.slice(1) }));
  protected readonly binTypes = BIN_TYPES;
  protected readonly strategies = STRATEGIES;

  protected readonly bins = signal<Bin[]>([]);
  protected readonly rules = signal<PutawayRule[]>([]);
  protected readonly refills = signal<ReplenishRule[]>([]);
  private readonly categories = toSignal(this.lookups.categories(), { initialValue: [] });
  protected readonly categoryOptions = computed(() => this.categories().map((c) => ({ value: c.id, label: c.name })));

  // New location.
  protected readonly level = signal<string | null>('bin');
  protected readonly parentId = signal<string | null>(null);
  protected readonly code = signal('');
  protected readonly binType = signal<string | null>('bulk');
  protected readonly capacity = signal('');
  protected readonly parentOptions = computed(() => parentsFor(this.bins(), this.level() ?? 'bin').map((b) => ({ value: b.id, label: `${b.path} (${b.level})` })));

  // New putaway rule.
  protected readonly strategy = signal<string | null>('fixed_bin');
  protected readonly ruleItem = signal<ItemRef | null>(null);
  protected readonly ruleCategory = signal<string | null>(null);
  protected readonly ruleBin = signal<string | null>(null);
  protected readonly priority = signal('100');
  /** A fixed bin is a storage bin; a category's area is any location above bins. */
  protected readonly ruleBinOptions = computed(() =>
    this.bins()
      .filter((b) => (this.strategy() === 'fixed_bin' ? b.level === 'bin' && BIN_TYPES.some((t) => t.value === b.bin_type) : b.level !== 'bin'))
      .map((b) => ({ value: b.id, label: b.path })),
  );

  // Refill rule.
  protected readonly refillItem = signal<ItemRef | null>(null);
  protected readonly refillBin = signal<string | null>(null);
  protected readonly min = signal('');
  protected readonly max = signal('');
  protected readonly madeTasks = signal<number | null>(null);
  protected readonly pickBinOptions = computed(() =>
    this.bins()
      .filter((b) => b.level === 'bin' && b.bin_type === 'pick')
      .map((b) => ({ value: b.id, label: b.code })),
  );

  constructor() {
    this.wh.load();
    effect(() => {
      this.wh.id();
      this.madeTasks.set(null);
      this.reload();
    });
  }

  private reload(): void {
    const id = this.wh.id();
    this.bins.set([]);
    this.rules.set([]);
    this.refills.set([]);
    if (!id) return;
    this.api.bins(id).subscribe({ next: (b) => this.bins.set(b), error: () => undefined });
    this.api.putawayRules(id).subscribe({ next: (r) => this.rules.set(r), error: () => undefined });
    this.api.replenishRules(id).subscribe({ next: (r) => this.refills.set(r), error: () => undefined });
  }

  protected strategyLabel(s: string): string {
    return STRATEGIES.find((x) => x.value === s)?.label ?? s;
  }

  protected isLow(r: ReplenishRule): boolean {
    return dec(r.qty).lt(dec(r.min_qty));
  }

  protected setup(): void {
    const wh = this.wh.id();
    if (!wh) return;
    this.submit.run(
      () => this.api.setupWarehouse(wh),
      () => {
        this.toast.success('Warehouse set up');
        this.reload();
      },
    );
  }

  protected addBin(): void {
    const wh = this.wh.id();
    const level = this.level() ?? 'bin';
    if (!wh) return;
    if (!this.code().trim()) {
      this.toast.warning('Type a code', 'The code is what is written on the location label.');
      return;
    }
    this.submit.run(
      () =>
        this.api.createBin({
          warehouse_id: wh,
          parent_id: this.parentId() ?? undefined,
          level,
          code: this.code().trim(),
          bin_type: level === 'bin' ? (this.binType() ?? 'bulk') : undefined,
          capacity_qty: level === 'bin' && this.capacity() !== '' ? this.capacity() : undefined,
        }),
      (b) => {
        this.toast.success(`Location ${b.code} added`);
        this.code.set('');
        this.capacity.set('');
        this.reload();
      },
    );
  }

  protected addRule(): void {
    const wh = this.wh.id();
    const strategy = this.strategy() ?? 'fixed_bin';
    if (!wh) return;
    const usesBin = strategy === 'fixed_bin' || strategy === 'by_category';
    const problem = ruleProblem({ strategy, binId: this.ruleBin(), categoryId: this.ruleCategory() }, this.bins());
    if (problem) {
      this.toast.warning('The rule is not complete', problem);
      return;
    }
    this.submit.run(
      () =>
        this.api.addPutawayRule({
          warehouse_id: wh,
          strategy,
          priority: Number(this.priority()) || 100,
          item_id: this.ruleItem()?.id,
          category_id: this.ruleCategory() ?? undefined,
          bin_id: usesBin ? (this.ruleBin() ?? undefined) : undefined,
        }),
      () => {
        this.toast.success('Rule added');
        this.ruleItem.set(null);
        this.ruleCategory.set(null);
        this.ruleBin.set(null);
        this.reload();
      },
    );
  }

  protected saveRefill(): void {
    const wh = this.wh.id();
    if (!wh) return;
    const problem = refillProblem({ item: this.refillItem(), binId: this.refillBin(), min: this.min(), max: this.max() });
    if (problem) {
      this.toast.warning('The refill rule is not complete', problem);
      return;
    }
    this.submit.run(
      () => this.api.setReplenishRule({ warehouse_id: wh, item_id: this.refillItem()!.id, pick_bin_id: this.refillBin()!, min_qty: this.min() || '0', max_qty: this.max() }),
      () => {
        this.toast.success('Refill rule saved');
        this.refillItem.set(null);
        this.min.set('');
        this.max.set('');
        this.reload();
      },
    );
  }

  protected runRefill(): void {
    const wh = this.wh.id();
    if (!wh) return;
    this.submit.run(
      () => this.api.runReplenishment(wh),
      (tasks) => {
        this.madeTasks.set(tasks.length);
        this.toast.success(tasks.length ? `${tasks.length} refill task(s) made` : 'Nothing needs a refill');
      },
    );
  }
}
