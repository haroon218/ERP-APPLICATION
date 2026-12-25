import { ChangeDetectionStrategy, Component, computed, effect, inject, input, linkedSignal, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { ItemRef, LookupApi, itemDetail, itemLabel } from '../../shared/data/lookup.api';
import { QtyPipe } from '../../shared/pipes/format.pipes';
import {
  AutocompleteComponent,
  BadgeComponent,
  ButtonComponent,
  CardComponent,
  DecimalInputComponent,
  DialogComponent,
  EmptyStateComponent,
  FormFieldComponent,
  IconComponent,
  InputComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SelectComponent,
  SkeletonComponent,
  TabsComponent,
} from '../../shared/ui';
import { dec } from '../../shared/util/decimal';
import { trimZeros } from '../../shared/util/doc-lines';
import { hasId } from '../../shared/util/ids';
import { submitState } from '../../shared/util/submit';
import { Bin, PutawayRule, ReplenishRule, WmsApi, WmsWarehouse, binTypeText } from './wms.api';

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
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    DecimalInputComponent,
    DialogComponent,
    EmptyStateComponent,
    FormFieldComponent,
    IconComponent,
    InputComponent,
    PageHeaderComponent,
    ProblemNoteComponent,
    SelectComponent,
    SkeletonComponent,
    TabsComponent,
  ],
  template: `
    <erp-page-header title="Locations" subtitle="Bins, where received goods go, and when picking shelves are refilled">
      <erp-select [options]="wh.options()" [value]="wh.id()" (valueChange)="wh.choose($event)" ariaLabel="Warehouse" placeholder="Warehouse" />
      @if (bins().length) {
        @switch (tab()) {
          @case ('rules') {
            @if (canRule) {<button erp-button variant="primary" type="button" data-new-rule (click)="openPanel('rule')"><erp-icon name="plus" [size]="16" />New rule</button>}
          }
          @case ('refill') {
            @if (canRun && refills().length) {<button erp-button type="button" data-run-refill [loading]="submit.saving()" (click)="runRefill()">Make refill tasks</button>}
            @if (canEdit) {<button erp-button variant="primary" type="button" data-new-refill (click)="openPanel('refill')"><erp-icon name="plus" [size]="16" />New refill rule</button>}
          }
          @default {
            @if (canAdd) {<button erp-button variant="primary" type="button" data-new-bin (click)="openPanel('bin')"><erp-icon name="plus" [size]="16" />New location</button>}
          }
        }
      }
    </erp-page-header>

    <div class="doc-stack">
      @if (!panel() && !removing()) {<erp-problem-note [problem]="submit.problem()" />}
      @if (madeTasks() !== null) {
        <div class="note note-info" data-refill-made>{{ madeTasks() ? madeTasks() + ' refill task(s) made.' : 'Every picking shelf has enough.' }} @if (madeTasks()) {<a routerLink="/warehouse/tasks">Open tasks</a>}</div>
      }
      <erp-card [flush]="true">
        @if (loading()) {
          <div class="pad"><erp-skeleton [lines]="5" height="24px" /></div>
        } @else if (!bins().length) {
          <erp-empty-state title="This warehouse has no bins yet" message="Set up makes the receiving, quality check, staging and damaged goods bins. Then add your own shelves.">
            @if (canAdd) {<button erp-button variant="primary" type="button" data-setup [disabled]="!wh.id()" [loading]="submit.saving()" (click)="setup()">Set up this warehouse</button>}
          </erp-empty-state>
        } @else {
          <erp-tabs [tabs]="tabs()" [active]="tab()" (activeChange)="tab.set($event)" />
          @if (tab() === 'bins') {
            <div class="toolbar">
              <erp-input class="search" type="search" [(value)]="q" placeholder="Code of a location" ariaLabel="Search locations" />
              <erp-select class="filter" [options]="kindOptions" [(value)]="kind" ariaLabel="Kind of location" />
              @if (chosen().size) {
                <span class="end acts">
                  <span class="muted">{{ chosen().size }} chosen</span>
                  <button erp-button size="sm" type="button" data-freeze [loading]="submit.saving()" (click)="setFrozen(true)">Freeze</button>
                  <button erp-button size="sm" type="button" data-unfreeze [loading]="submit.saving()" (click)="setFrozen(false)">Release</button>
                </span>
              }
            </div>
            <div class="scroll">
              <table class="erp-table" data-bins>
                <thead>
                  <tr>@if (canFreeze) {<th class="tick"></th>}<th>Location</th><th>Level</th><th>Kind</th><th class="num">Holds up to</th><th class="num">Pick order</th><th></th></tr>
                </thead>
                <tbody>
                  @for (b of shownBins(); track b.id) {
                    <tr>
                      @if (canFreeze) {<td class="tick">@if (b.level === 'bin') {<label class="box"><input type="checkbox" [checked]="chosen().has(b.id)" (change)="toggle(b.id)" [attr.aria-label]="'Choose ' + b.code" /></label>}</td>}
                      <td><b>{{ pathText(b.path) }}</b></td>
                      <td>{{ levelText(b.level) }}</td>
                      <td>{{ b.level === 'bin' ? binKind(b.bin_type) : '' }}</td>
                      <td class="num">{{ b.capacity_qty ? (b.capacity_qty | qty) : '' }}</td>
                      <td class="num">{{ b.level === 'bin' && b.pick_sequence ? b.pick_sequence : '' }}</td>
                      <td class="tail">
                        @if (b.frozen) {<erp-badge tone="warning">Frozen</erp-badge>}
                        @if (canEdit) {<button erp-button size="sm" variant="ghost" type="button" [attr.aria-label]="'Change ' + b.code" (click)="editBin(b)">Change</button>}
                        @if (canDeleteBin && !b.is_system) {<button erp-button size="sm" variant="ghost" type="button" [attr.aria-label]="'Delete ' + b.code" (click)="ask('bins', b.id, 'location ' + b.code)">Delete</button>}
                      </td>
                    </tr>
                  } @empty {
                    <tr><td colspan="7" class="muted">No location matches.</td></tr>
                  }
                </tbody>
              </table>
            </div>
          } @else if (tab() === 'rules') {
            @if (!rules().length) {
              <erp-empty-state title="No rules" message="Without a rule, goods go where the item already is, else to the nearest empty bin." />
            } @else {
              <div class="scroll">
                <table class="erp-table" data-putaway-rules>
                  <thead><tr><th>Tried</th><th>For</th><th>Rule</th><th>Location</th><th></th></tr></thead>
                  <tbody>
                    @for (r of rules(); track r.id; let i = $index) {
                      <tr>
                        <td>{{ i + 1 }}</td><td>{{ r.item_name || r.category_name || 'Everything' }}</td><td>{{ strategyLabel(r.strategy) }}</td><td>{{ r.bin_code }}</td>
                        <td class="tail">
                          @if (canEditRule) {<button erp-button size="sm" variant="ghost" type="button" [attr.aria-label]="'Change rule ' + (i + 1)" (click)="editRule(r)">Change</button>}
                          @if (canDeleteRule) {<button erp-button size="sm" variant="ghost" type="button" [attr.aria-label]="'Delete rule ' + (i + 1)" (click)="ask('putaway-rules', r.id, 'rule ' + (i + 1))">Delete</button>}
                        </td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            }
          } @else {
            @if (!refills().length) {
              <erp-empty-state title="No refill rules" message="Say the least and the most of an item its picking shelf may have. Tasks then bring more from storage." />
            } @else {
              <div class="scroll">
                <table class="erp-table" data-refills>
                  <thead><tr><th>Item</th><th>Picking shelf</th><th class="num">Least</th><th class="num">Most</th><th class="num">There now</th><th></th></tr></thead>
                  <tbody>
                    @for (r of refills(); track r.id) {
                      <tr>
                        <td>{{ r.item_name }} <span class="muted">{{ r.item_code }}</span></td>
                        <td>{{ r.bin_code }}</td>
                        <td class="num">{{ r.min_qty | qty }}</td>
                        <td class="num">{{ r.max_qty | qty }}</td>
                        <td class="num">{{ r.qty | qty }}</td>
                        <td class="tail">@if (isLow(r)) {<erp-badge tone="warning">Refill</erp-badge>} @if (canEdit) {<button erp-button size="sm" variant="ghost" type="button" [attr.aria-label]="'Change refill of ' + r.item_name" (click)="editRefill(r)">Change</button>
                          <button erp-button size="sm" variant="ghost" type="button" [attr.aria-label]="'Delete refill of ' + r.item_name" (click)="ask('replenishment-rules', r.id, 'the refill rule of ' + r.item_name)">Delete</button>}</td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            }
          }
        }
      </erp-card>
    </div>

    <erp-dialog [side]="true" width="440px" [title]="panelTitle()" [visible]="!!panel()" (visibleChange)="$event || panel.set(null)">
      <div class="doc-stack">
        <erp-problem-note [problem]="submit.problem()" />
        @switch (panel()) {
          @case ('bin') {
            @if (!was()) {<erp-form-field label="Level"><erp-select [options]="levelOptions" [(value)]="level" ariaLabel="Level" /></erp-form-field>}
            @if (!was() && parentOptions().length) {
              <erp-form-field label="Inside"><erp-select [options]="parentOptions()" [(value)]="parentId" [clearable]="true" placeholder="Top of the warehouse" ariaLabel="Inside" /></erp-form-field>
            }
            <erp-form-field label="Code" [required]="true" hint="As on the label, like A-01-03" [error]="submit.errors()['code']"><erp-input [(value)]="code" [disabled]="systemBin()" ariaLabel="Location code" (enter)="addBin()" /></erp-form-field>
            @if (level() === 'bin') {
              @if (systemBin()) {
                <div class="note note-info">Every warehouse has this {{ binKind(binType() ?? '') }} bin: its code and kind stay.</div>
              } @else {
                <erp-form-field label="Kind"><erp-select [options]="binTypes" [(value)]="binType" ariaLabel="Kind of bin" /></erp-form-field>
              }
              <erp-form-field label="Holds up to" hint="Empty = no limit"><erp-decimal-input [precision]="6" [(value)]="capacity" ariaLabel="Capacity" /></erp-form-field>
              <erp-form-field label="Pick order" hint="Pickers walk from the lowest number to the highest"><erp-input [(value)]="sequence" inputmode="numeric" ariaLabel="Pick order" /></erp-form-field>
            }
          }
          @case ('rule') {
            <erp-form-field label="Rule"><erp-select [options]="strategies" [(value)]="strategy" ariaLabel="Putaway rule" /></erp-form-field>
            <erp-form-field label="Only this item"><erp-autocomplete [search]="lookups.searchItems" [display]="itemLabel" [detail]="itemDetail" [(selected)]="ruleItem" placeholder="Any item" ariaLabel="Rule item" /></erp-form-field>
            <erp-form-field label="Only this category"><erp-select [options]="categoryOptions()" [(value)]="ruleCategory" [clearable]="true" placeholder="Any category" ariaLabel="Rule category" /></erp-form-field>
            @if (strategy() === 'fixed_bin' || strategy() === 'by_category') {
              <erp-form-field [label]="strategy() === 'fixed_bin' ? 'Bin' : 'Area'" [required]="true"><erp-select [options]="ruleBinOptions()" [(value)]="ruleBin" ariaLabel="Rule location" placeholder="Choose" /></erp-form-field>
            }
            <erp-form-field label="Order" hint="The lowest number is tried first"><erp-input [(value)]="priority" inputmode="numeric" ariaLabel="Rule order" /></erp-form-field>
          }
          @case ('refill') {
            @if (!was()) {
            <erp-form-field label="Item" [required]="true"><erp-autocomplete [search]="lookups.searchItems" [display]="itemLabel" [detail]="itemDetail" [(selected)]="refillItem" placeholder="Type an item" ariaLabel="Refill item" /></erp-form-field>
            <erp-form-field label="Picking shelf" [required]="true" [hint]="pickBinOptions().length ? '' : 'Add a bin of the kind Picking shelf first'"><erp-select [options]="pickBinOptions()" [(value)]="refillBin" placeholder="Choose" ariaLabel="Picking shelf" /></erp-form-field>
            }
            <erp-form-field label="Least" hint="Below this, a refill task is made"><erp-decimal-input [precision]="6" [(value)]="min" ariaLabel="Least" /></erp-form-field>
            <erp-form-field label="Most" [required]="true" hint="Refilled up to this"><erp-decimal-input [precision]="6" [(value)]="max" ariaLabel="Most" /></erp-form-field>
          }
        }
        @if (panelError()) {<div class="note note-danger">{{ panelError() }}</div>}
      </div>
      <div dialog-footer>
        <button erp-button type="button" (click)="panel.set(null)">Close</button>
        @switch (panel()) {
          @case ('bin') {<button erp-button variant="primary" type="button" data-add-bin [loading]="submit.saving()" (click)="addBin()">{{ was() ? 'Save' : 'Add location' }}</button>}
          @case ('rule') {<button erp-button variant="primary" type="button" data-add-rule [loading]="submit.saving()" (click)="addRule()">{{ was() ? 'Save' : 'Add rule' }}</button>}
          @case ('refill') {<button erp-button variant="primary" type="button" data-save-refill [loading]="submit.saving()" (click)="saveRefill()">Save</button>}
        }
      </div>
    </erp-dialog>

    <erp-dialog [title]="'Delete ' + (removing()?.name ?? '') + '?'" [visible]="!!removing()" (visibleChange)="$event || removing.set(null)">
      <div class="doc-stack">
        <erp-problem-note [problem]="submit.problem()" />
        <p class="flat">{{ removing()?.list === 'bins' ? 'Only an empty location that no rule, task or count uses can be deleted.' : 'Tasks already made stay as they are.' }}</p>
      </div>
      <div dialog-footer>
        <button erp-button type="button" (click)="removing.set(null)">Go back</button>
        <button erp-button variant="danger" type="button" data-delete [loading]="submit.saving()" (click)="remove()">Delete</button>
      </div>
    </erp-dialog>
  `,
  styles: `
    .scroll {
      overflow-x: auto;
    }
    .pad {
      padding: var(--sp-4);
    }
    .acts {
      display: inline-flex;
      gap: var(--sp-2);
      align-items: center;
    }
    .tick {
      width: 44px;
      padding-inline-end: 0;
    }
    .box {
      display: grid;
      place-items: center;
      min-height: 36px;
      min-width: 36px;
      margin-block: -8px;
    }
    .flat {
      margin: 0;
    }
    .tail {
      text-align: end;
      white-space: nowrap;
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

  private readonly auth = inject(AuthStore);
  protected readonly canAdd = this.auth.can('wms.bin.create');
  protected readonly canEdit = this.auth.can('wms.bin.edit');
  protected readonly canDeleteBin = this.auth.can('wms.bin.delete');
  protected readonly canEditRule = this.auth.can('wms.putaway_rule.edit');
  protected readonly canDeleteRule = this.auth.can('wms.putaway_rule.delete');
  protected readonly canRule = this.auth.can('wms.putaway_rule.create');
  protected readonly canFreeze = this.auth.can('wms.count.freeze');
  protected readonly canRun = this.auth.can('wms.task.create');

  /** `?tab=rules` or `?tab=refill` opens that part. */
  readonly start = input<string>('', { alias: 'tab' });
  protected readonly tab = linkedSignal<string>(() => (['rules', 'refill'].includes(this.start()) ? this.start() : 'bins'));
  protected readonly tabs = computed(() => [
    { id: 'bins', label: `Locations (${this.bins().length})` },
    { id: 'rules', label: 'Where goods go' },
    { id: 'refill', label: 'Shelf refill' },
  ]);
  protected readonly panel = signal<'bin' | 'rule' | 'refill' | null>(null);
  /** The record being changed; null while adding one. */
  protected readonly was = signal<{ id: string; version: number; title: string; bin?: Bin } | null>(null);
  protected readonly systemBin = computed(() => !!this.was()?.bin?.is_system);
  protected readonly removing = signal<{ list: 'bins' | 'putaway-rules' | 'replenishment-rules'; id: string; name: string } | null>(null);
  protected readonly panelTitle = computed(() => (this.was()?.title ?? { bin: 'New location', rule: 'New putaway rule', refill: 'New refill rule' }[this.panel() ?? 'bin']));
  protected readonly panelError = signal('');
  protected readonly loading = signal(false);
  protected readonly q = signal('');
  protected readonly kind = signal<string | null>('');
  protected readonly kindOptions = [
    { value: '', label: 'All locations' },
    { value: 'pick', label: 'Picking shelves' },
    { value: 'bulk', label: 'Bulk storage' },
    { value: 'reserve', label: 'Reserve' },
    { value: 'area', label: 'Zones, aisles and racks' },
    { value: 'frozen', label: 'Frozen' },
  ];
  protected readonly shownBins = computed(() => {
    const q = this.q().trim().toLowerCase();
    const k = this.kind();
    return this.bins().filter((b) => {
      if (q && !b.path.toLowerCase().includes(q)) return false;
      if (k === 'area') return b.level !== 'bin';
      if (k === 'frozen') return b.frozen;
      return !k || (b.level === 'bin' && b.bin_type === k);
    });
  });
  protected readonly chosen = signal<Set<string>>(new Set());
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
  protected readonly sequence = signal('');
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
      this.bins.set([]);
      this.rules.set([]);
      this.refills.set([]);
      this.madeTasks.set(null);
      this.reload();
    });
  }

  private reload(): void {
    const id = this.wh.id();
    this.chosen.set(new Set());
    if (!id) return;
    this.loading.set(true);
    this.api.bins(id).subscribe({
      next: (b) => {
        this.loading.set(false);
        this.bins.set(b);
      },
      error: (e: unknown) => {
        this.loading.set(false);
        this.toast.problem(toProblem(e));
      },
    });
    this.api.putawayRules(id).subscribe({ next: (r) => this.rules.set(r), error: () => undefined });
    this.api.replenishRules(id).subscribe({ next: (r) => this.refills.set(r), error: () => undefined });
  }

  protected binKind = binTypeText;

  protected levelText(level: string): string {
    return level.charAt(0).toUpperCase() + level.slice(1);
  }

  /** "/A/01/A-01-03/" → "A / 01 / A-01-03". */
  protected pathText(path: string): string {
    return path.split('/').filter(Boolean).join(' / ');
  }

  protected openPanel(p: 'bin' | 'rule' | 'refill'): void {
    this.submit.reset();
    this.panelError.set('');
    this.was.set(null);
    this.level.set('bin');
    this.parentId.set(null);
    this.code.set('');
    this.binType.set('bulk');
    this.capacity.set('');
    this.sequence.set('');
    this.strategy.set('fixed_bin');
    this.ruleItem.set(null);
    this.ruleCategory.set(null);
    this.ruleBin.set(null);
    this.priority.set('100');
    this.refillItem.set(null);
    this.refillBin.set(this.pickBinOptions()[0]?.value ?? null);
    this.min.set('');
    this.max.set('');
    this.panel.set(p);
  }

  protected editBin(b: Bin): void {
    this.openPanel('bin');
    this.was.set({ id: b.id, version: b.version, title: `Change ${b.code}`, bin: b });
    this.level.set(b.level);
    this.code.set(b.code);
    this.binType.set(b.bin_type);
    this.capacity.set(trimZeros(b.capacity_qty ?? ''));
    this.sequence.set(b.pick_sequence ? String(b.pick_sequence) : '');
  }

  protected editRule(r: PutawayRule): void {
    this.openPanel('rule');
    this.was.set({ id: r.id, version: r.version, title: 'Change putaway rule' });
    this.strategy.set(r.strategy);
    this.ruleCategory.set(hasId(r.category_id) ? r.category_id : null);
    this.ruleBin.set(hasId(r.bin_id) ? r.bin_id : null);
    this.priority.set(String(r.priority));
    if (hasId(r.item_id)) this.ruleItem.set({ id: r.item_id, name: r.item_name } as ItemRef);
  }

  protected editRefill(r: ReplenishRule): void {
    this.openPanel('refill');
    this.was.set({ id: r.id, version: r.version, title: `Refill ${r.item_name} on ${r.bin_code}` });
    this.refillBin.set(r.pick_bin_id);
    this.min.set(trimZeros(r.min_qty));
    this.max.set(trimZeros(r.max_qty));
  }

  protected ask(list: 'bins' | 'putaway-rules' | 'replenishment-rules', id: string, name: string): void {
    this.submit.reset();
    this.removing.set({ list, id, name });
  }

  protected remove(): void {
    const r = this.removing();
    if (!r) return;
    this.submit.run(
      () => this.api.remove(r.list, r.id),
      () => {
        this.removing.set(null);
        this.toast.success('Deleted');
        this.reload();
      },
    );
  }

  protected toggle(id: string): void {
    this.chosen.update((s) => {
      const next = new Set(s);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  /** Frozen bins: nothing is picked from them or put in them, for example during a count. */
  protected setFrozen(frozen: boolean): void {
    const wh = this.wh.id();
    if (!wh) return;
    const ids = [...this.chosen()];
    this.submit.run(
      () => this.api.freezeBins(wh, ids, frozen),
      () => {
        this.toast.success(frozen ? `${ids.length} bin(s) frozen` : `${ids.length} bin(s) released`);
        this.reload();
      },
    );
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
    if (!this.submit.check(this.code().trim() ? {} : { code: 'Type what is written on the location label.' })) return;
    const was = this.was();
    if (was) {
      this.submit.run(
        () =>
          this.api.changeBin(was.id, {
            code: this.code().trim(),
            bin_type: this.binType() ?? undefined,
            capacity_qty: this.capacity() || undefined,
            capacity_weight: was.bin?.capacity_weight ?? undefined,
            pick_sequence: Number(this.sequence()) || 0,
            version: was.version,
          }),
        (b) => {
          this.toast.success(`Location ${b.code} changed`);
          this.panel.set(null);
          this.reload();
        },
      );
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
          pick_sequence: level === 'bin' && Number(this.sequence()) > 0 ? Number(this.sequence()) : undefined,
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
    this.panelError.set(problem);
    if (problem) return;
    const was = this.was();
    const body = {
      strategy,
      priority: Number(this.priority()) || 100,
      item_id: this.ruleItem()?.id,
      category_id: this.ruleCategory() ?? undefined,
      bin_id: usesBin ? (this.ruleBin() ?? undefined) : undefined,
    };
    this.submit.run<unknown>(
      () => (was ? this.api.changePutawayRule(was.id, { ...body, version: was.version }) : this.api.addPutawayRule({ ...body, warehouse_id: wh })),
      () => {
        this.toast.success(was ? 'Rule changed' : 'Rule added');
        this.panel.set(null);
        this.reload();
      },
    );
  }

  protected saveRefill(): void {
    const wh = this.wh.id();
    if (!wh) return;
    const was = this.was();
    const problem = refillProblem({ item: was ?? this.refillItem(), binId: this.refillBin(), min: this.min(), max: this.max() });
    this.panelError.set(problem);
    if (problem) return;
    this.submit.run(
      () =>
        was
          ? this.api.changeReplenishRule(was.id, { min_qty: this.min() || '0', max_qty: this.max(), version: was.version })
          : this.api.setReplenishRule({ warehouse_id: wh, item_id: this.refillItem()!.id, pick_bin_id: this.refillBin()!, min_qty: this.min() || '0', max_qty: this.max() }),
      () => {
        this.toast.success('Refill rule saved');
        this.panel.set(null);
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
