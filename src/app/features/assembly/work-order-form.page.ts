import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ToastService } from '../../core/notify/toast.service';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import { ItemRef, LookupApi, Warehouse, itemDetail, itemLabel, warehouseOptionsFor } from '../../shared/data/lookup.api';
import { AutocompleteComponent, ButtonComponent, CardComponent, DecimalInputComponent, EmptyStateComponent, FormActionsComponent, FormFieldComponent, FormSectionComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent, SelectComponent, SkeletonComponent } from '../../shared/ui';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import { opt } from '../../shared/util/body';
import { rfc3339 } from '../../shared/util/dates';
import { dec, mul, toFixed, toQtyString } from '../../shared/util/decimal';
import { loadState, today } from '../../shared/util/load';
import { submitState } from '../../shared/util/submit';
import { AssemblyApi, CostingCard, scaleCard } from './assembly.api';
import { RecipeFormComponent } from './recipe-form';
import { MfgApi, WorkOrderRequest } from './mfg.api';

export interface WorkOrderForm {
  warehouseId: string;
  date: string;
  itemId: string;
  qty: string;
  manualIssue: boolean;
  plannedStart: string;
  plannedEnd: string;
  notes: string;
}

/** POST /mfg/work-orders body: dates RFC 3339, the recipe and routing are the item's defaults. */
export function workOrderBody(f: WorkOrderForm): WorkOrderRequest {
  return {
    warehouse_id: f.warehouseId,
    date: rfc3339(f.date),
    item_id: f.itemId,
    qty: toQtyString(f.qty),
    manual_issue: f.manualIssue || undefined,
    planned_start: rfc3339(f.plannedStart) || undefined,
    planned_end: rfc3339(f.plannedEnd) || undefined,
    notes: opt(f.notes),
  };
}

/** New work order: what to make, how many, and where. Parts come from the item's recipe. */
@Component({
  selector: 'erp-work-order-form-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, AutocompleteComponent, ButtonComponent, CardComponent, DecimalInputComponent, FormFieldComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent, SelectComponent, FormActionsComponent, FormSectionComponent, EmptyStateComponent, SkeletonComponent, RecipeFormComponent, MoneyPipe],
  template: `
    <erp-page-header title="New work order" subtitle="Parts and steps come from the item's recipe" back="/make/work-orders" backLabel="Work orders" />
    <div class="doc-stack form">
      <erp-problem-note [problem]="submit.problem()" />
      <erp-card [flush]="true">
        <erp-form-section title="Make" help="What to make, how many and where it comes into stock.">
          <erp-form-field label="Item to make" [required]="true" [error]="errors()['item_id']">
            <erp-autocomplete [search]="lookups.searchItems" [display]="itemLabel" [detail]="itemDetail" [selected]="item()" (selectedChange)="pick($event)" [invalid]="!!errors()['item_id']" placeholder="Type the finished item" ariaLabel="Item to make" />
          </erp-form-field>
          <erp-form-field label="Quantity" [required]="true" [error]="errors()['qty']">
            <erp-decimal-input [(value)]="qty" [precision]="precision()" [suffix]="item()?.base_uom_code ?? ''" [invalid]="!!errors()['qty']" ariaLabel="Quantity" (enter)="save()" />
          </erp-form-field>
          <erp-form-field label="Warehouse" [required]="true" [error]="errors()['warehouse_id']">
            <erp-select [options]="warehouseOptions()" [(value)]="warehouseId" ariaLabel="Warehouse" />
          </erp-form-field>
          <erp-form-field label="Date" [required]="true" [error]="errors()['date']">
            <erp-input type="date" [(value)]="date" ariaLabel="Date" />
          </erp-form-field>
        </erp-form-section>
        <erp-form-section title="Plan" help="When the floor starts and when it should be ready. Planning uses these dates.">
          <erp-form-field label="Planned start"><erp-input type="date" [(value)]="plannedStart" ariaLabel="Planned start" /></erp-form-field>
          <erp-form-field label="Planned end" [error]="errors()['planned_end']"><erp-input type="date" [(value)]="plannedEnd" ariaLabel="Planned end" /></erp-form-field>
          <erp-form-field class="all" label="Notes"><erp-input [(value)]="notes" ariaLabel="Notes" /></erp-form-field>
          <label class="line all">
            <button type="button" class="sw" role="switch" [attr.aria-checked]="manualIssue()" aria-label="Issue parts by hand" (click)="manualIssue.set(!manualIssue())"><i></i></button>
            <span>Issue parts by hand<small>Off: the recipe's parts are taken from stock when output is recorded.</small></span>
          </label>
        </erp-form-section>
      </erp-card>
      @if (item()) {
        <erp-card title="Parts needed" [subtitle]="card.data() ? 'From the recipe in use, for the quantity above.' : ''" [flush]="true">
          @if (card.loading()) {
            <div class="pad"><erp-skeleton [lines]="3" height="20px" /></div>
          } @else if (card.error(); as err) {
            <erp-empty-state [title]="noRecipe() ? 'No recipe yet' : 'The parts could not be shown'" [message]="noRecipe() ? 'A work order needs a recipe: write one first.' : err.detail || err.title">
              @if (noRecipe() && canRecipe) {<button erp-button variant="primary" type="button" (click)="writing.set(true)">Write the recipe</button>}
            </erp-empty-state>
          } @else {
            <div class="wide">
              <table class="erp-table">
                <thead><tr><th>Part</th><th class="num">Needed</th><th class="num">Cost (estimate)</th></tr></thead>
                <tbody>@for (p of parts(); track $index) {<tr><td>{{ p.name }}</td><td class="num">{{ p.qty }} {{ p.uom }}</td><td class="num">{{ p.cost | money }}</td></tr>}</tbody>
              </table>
            </div>
          }
        </erp-card>
      }
      <erp-form-actions>
        <span form-info>@if (parts().length) {About <strong>{{ total() | money }}</strong> to make}</span>
        <a erp-button routerLink="/make/work-orders">Cancel</a>
        <button erp-button variant="primary" type="button" [loading]="submit.saving()" (click)="save()">Save work order <kbd>Ctrl S</kbd></button>
      </erp-form-actions>
    </div>
    <erp-recipe-form [(open)]="writing" [startItem]="item()" (saved)="pick(item())" />
  `,
  styles: `
    .form { max-width: 1040px; }
    .all { grid-column: 1 / -1; }
    .line { display: flex; gap: 12px; align-items: flex-start; }
    .line small { display: block; color: var(--text-muted); }
    .pad { padding: 12px 18px; }
    .wide { overflow-x: auto; }
  `,
})
export class WorkOrderFormPage {
  private readonly api = inject(MfgApi);
  private readonly ctx = inject(ContextStore);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  protected readonly lookups = inject(LookupApi);
  protected readonly itemLabel = itemLabel;
  protected readonly itemDetail = itemDetail;

  protected readonly submit = submitState();
  protected readonly errors = this.submit.errors;
  private readonly warehouses = signal<Warehouse[]>([]);
  protected readonly warehouseOptions = computed(() => warehouseOptionsFor(this.warehouses(), this.ctx.branchId()));

  protected readonly item = signal<ItemRef | null>(null);
  protected readonly qty = signal('');
  protected readonly warehouseId = signal<string | null>(null);
  protected readonly date = signal(today());
  protected readonly plannedStart = signal('');
  protected readonly plannedEnd = signal('');
  protected readonly notes = signal('');
  protected readonly manualIssue = signal(false);
  private readonly costing = inject(AssemblyApi);
  protected readonly canRecipe = inject(AuthStore).can('mfg.bom.create');
  private readonly canCost = inject(AuthStore).can('mfg.costing.view');
  protected readonly writing = signal(false);
  protected readonly card = loadState<CostingCard>();
  protected readonly noRecipe = computed(() => this.card.error()?.code === 'no_recipe' || this.card.error()?.status === 404);
  protected readonly parts = computed(() => (this.card.data() ? scaleCard(this.card.data()!, this.qty() || '0') : []));
  protected readonly total = computed(() => toFixed(mul(this.card.data()?.unit_cost ?? '0', this.qty() || '0'), 2));
  protected readonly precision = computed(() => this.item()?.base_uom_precision ?? 3);

  constructor() {
    inject(ShortcutService).registerFor(inject(DestroyRef), [{ combo: 'ctrl+s', description: 'Save the work order', handler: () => this.save() }]);
    this.lookups.warehouses().subscribe({
      next: (w) => {
        this.warehouses.set(w);
        if (!this.warehouseId()) this.warehouseId.set(this.warehouseOptions()[0]?.value ?? null);
      },
      error: () => this.warehouses.set([]),
    });
  }

  protected pick(i: ItemRef | null): void {
    this.item.set(i);
    this.card.set(null);
    if (i && this.canCost) this.card.run(this.costing.costingCard(i.id));
  }

  private validate(): Record<string, string> {
    const e: Record<string, string> = {};
    if (!this.item()) e['item_id'] = 'Choose the item to make.';
    if (this.qty() === '' || dec(this.qty()).lte(0)) e['qty'] = 'Enter how many to make.';
    if (!this.warehouseId()) e['warehouse_id'] = 'Choose the warehouse.';
    if (!this.date()) e['date'] = 'Enter the date.';
    if (this.plannedStart() && this.plannedEnd() && this.plannedEnd() < this.plannedStart()) e['planned_end'] = 'The end is before the start.';
    return e;
  }

  protected save(): void {
    if (!this.submit.check(this.validate())) {
      this.toast.warning('Cannot save yet', Object.values(this.errors())[0]);
      return;
    }
    const body = workOrderBody({
      warehouseId: this.warehouseId()!,
      date: this.date(),
      itemId: this.item()!.id,
      qty: this.qty(),
      manualIssue: this.manualIssue(),
      plannedStart: this.plannedStart(),
      plannedEnd: this.plannedEnd(),
      notes: this.notes(),
    });
    this.submit.run(
      (key) => this.api.createWorkOrder(body, key),
      (wo) => {
        this.toast.success(`Work order ${wo.doc_no} created`);
        void this.router.navigate(['/make/work-orders', wo.id]);
      },
    );
  }
}
