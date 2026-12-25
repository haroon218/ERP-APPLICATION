import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { map } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ApiClient } from '../../core/http/api-client';
import { ToastService } from '../../core/notify/toast.service';
import { ItemRef, LookupApi, PartyRef, Warehouse, itemDetail, itemLabel, partyDetail, partyLabel, warehouseOptionsFor } from '../../shared/data/lookup.api';
import {
  AutocompleteComponent,
  BadgeComponent,
  ButtonComponent,
  CardComponent,
  DialogComponent,
  ErrorStateComponent,
  EmptyStateComponent,
  FormFieldComponent,
  IconComponent,
  InputComponent,
  LineColumn,
  LineGridComponent,
  LineRow,
  PageHeaderComponent,
  SelectComponent,
  newRowId,
} from '../../shared/ui';
import { clean } from '../../shared/util/body';
import { dec, formatMoney } from '../../shared/util/decimal';
import { trimZeros } from '../../shared/util/doc-lines';
import { today } from '../../shared/util/load';

/** sales.Recurring */
export interface Recurring {
  id: string;
  name: string;
  customer_name: string;
  frequency: string;
  next_date: string;
  end_date?: string;
  is_active: boolean;
  lines: { item_id: string; qty: string; unit_price?: string }[];
  invoices: number;
  last_error?: string;
}

/** sales.RecurringRun */
export interface RecurringRun {
  name: string;
  doc_no?: string;
  total: string;
  error?: string;
}

interface Row extends LineRow {
  item: ItemRef | null;
  qty: string;
  price: string;
}

const blank = (): Row => ({ _id: newRowId(), item: null, qty: '1', price: '' });

export const FREQUENCIES = [
  { value: 'weekly', label: 'Every week' },
  { value: 'monthly', label: 'Every month' },
  { value: 'quarterly', label: 'Every 3 months' },
  { value: 'yearly', label: 'Every year' },
];

/** What stops a recurring invoice from being saved, or null. */
export function recurringProblem(name: string, customerId: string | undefined, lines: { item_id?: string; qty: string }[]): string | null {
  if (!name.trim()) return 'Give it a name, such as "Acme monthly support".';
  if (!customerId) return 'Choose the customer to invoice.';
  if (!lines.length) return 'Add at least one item.';
  return lines.every((l) => l.item_id && l.qty && dec(l.qty).gt(0)) ? null : 'Every line needs an item and a quantity.';
}

/** What a run did, in one sentence. */
export function runSummary(runs: RecurringRun[]): string {
  const made = runs.filter((r) => !r.error);
  const failed = runs.length - made.length;
  if (!runs.length) return 'Nothing is due today.';
  return `${made.length} invoice${made.length === 1 ? '' : 's'} made` + (failed ? `, ${failed} could not be made` : '');
}

/**
 * Sell → Recurring Invoices (X12, ADR-0057): an invoice that repeats every week, month, quarter or year, such as
 * a retainer or a support contract. The system makes each one on its date; "Make due invoices" does it now.
 */
@Component({
  selector: 'erp-recurring-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DatePipe,
    AutocompleteComponent,
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    DialogComponent,
    ErrorStateComponent,
    FormFieldComponent,
    InputComponent,
    LineGridComponent,
    IconComponent,
    EmptyStateComponent,
    PageHeaderComponent,
    SelectComponent,
  ],
  template: `
    <erp-page-header title="Recurring invoices" subtitle="Invoices that repeat: retainers, support, rent, subscriptions">
      @if (canCreate) {
        <button erp-button type="button" data-run-recurring [loading]="busy()" (click)="run()">Make due invoices</button>
        <button erp-button variant="primary" type="button" data-new-recurring (click)="start()"><erp-icon name="plus" [size]="16" />New recurring invoice</button>
      }
    </erp-page-header>

    @if (error(); as err) {
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else {
      <div class="kpis">
        <div><b>{{ live().length }}</b><span>Active</span></div>
        <div [class.warn]="due() > 0"><b>{{ due() }}</b><span>Due now, not made yet</span></div>
        <div [class.bad]="failing() > 0"><b>{{ failing() }}</b><span>Last try failed</span></div>
        <div><b>{{ made() }}</b><span>Invoices made so far</span></div>
      </div>
      <erp-card [flush]="true"><div class="scroll">
        <table class="erp-table" aria-label="Recurring invoices">
          <thead><tr><th>Name</th><th>Customer</th><th>Repeats</th><th>Next invoice</th><th class="num">Made</th><th>Status</th><th></th></tr></thead>
          <tbody>
            @for (r of rows(); track r.id) {
              <tr>
                <td><strong>{{ r.name }}</strong>@if (r.last_error) {<div class="err">Last try failed: {{ r.last_error }}</div>}</td>
                <td>{{ r.customer_name }}</td>
                <td>{{ frequency(r.frequency) }}</td>
                <td>{{ r.next_date | date: 'mediumDate' }}@if (r.end_date) {<span class="muted"> · until {{ r.end_date | date: 'mediumDate' }}</span>}</td>
                <td class="num" data-made>{{ r.invoices }}</td>
                <td><erp-badge [tone]="r.is_active ? 'success' : 'neutral'">{{ r.is_active ? 'Active' : 'Paused' }}</erp-badge></td>
                <td class="num">@if (canCreate) {<button erp-button size="sm" type="button" data-toggle-recurring (click)="toggle(r)">{{ r.is_active ? 'Pause' : 'Resume' }}</button>}</td>
              </tr>
            } @empty {
              <tr><td colspan="7">
                <erp-empty-state title="Nothing repeats yet" message="Set one up once and the invoice is made for you on its date.">
                  @if (canCreate) {<button erp-button variant="primary" type="button" (click)="start()">New recurring invoice</button>}
                </erp-empty-state>
              </td></tr>
            }
          </tbody>
        </table>
      </div></erp-card>
    }

    <erp-dialog title="New recurring invoice" [side]="true" width="760px" [(visible)]="open">
      <div class="doc-head">
        <erp-form-field label="Name" [required]="true"><erp-input [(value)]="name" ariaLabel="Name" /></erp-form-field>
        <erp-form-field label="Customer" [required]="true">
          <erp-autocomplete [search]="lookups.searchCustomers" [display]="partyLabel" [detail]="partyDetail" [(selected)]="customer" ariaLabel="Customer" />
        </erp-form-field>
        <erp-form-field label="Repeats"><erp-select [options]="frequencies" [(value)]="freq" ariaLabel="Repeats" /></erp-form-field>
        <erp-form-field label="First invoice"><erp-input type="date" [(value)]="startDate" ariaLabel="First invoice" /></erp-form-field>
        <erp-form-field label="Until" hint="Blank = until you pause it."><erp-input type="date" [(value)]="endDate" ariaLabel="Until" /></erp-form-field>
        <erp-form-field label="Warehouse"><erp-select [options]="warehouseOptions()" [(value)]="warehouseId" ariaLabel="Warehouse" /></erp-form-field>
      </div>
      <erp-line-grid class="lines" [columns]="columns" [rows]="lines()" (rowsChange)="lines.set($event)" [newRow]="newRow" />
      <p class="muted">Leave the price blank to take the item's price on the day of each invoice.</p>
      @if (formError()) {<p class="err" role="alert">{{ formError() }}</p>}
      <div dialog-footer class="foot">
        <button erp-button type="button" (click)="open.set(false)">Go back</button>
        <button erp-button variant="primary" type="button" data-save-recurring [loading]="busy()" (click)="save()">Save</button>
      </div>
    </erp-dialog>
  `,
  styles: `
    .lines { display: block; margin-block: var(--sp-4); }
    .foot { display: flex; justify-content: flex-end; gap: var(--sp-2); }
    .scroll { overflow-x: auto; }
    @media (max-width: 720px) { .scroll > table { min-width: 620px; } }
    .err { color: var(--danger); font-size: 12px; }
  `,
})
export class RecurringPage {
  private readonly api = inject(ApiClient);
  private readonly toast = inject(ToastService);
  private readonly ctx = inject(ContextStore);
  protected readonly lookups = inject(LookupApi);
  protected readonly canCreate = inject(AuthStore).can('sales.invoice.create');
  protected readonly partyLabel = partyLabel;
  protected readonly partyDetail = partyDetail;
  protected readonly frequencies = FREQUENCIES;
  protected readonly newRow = blank;
  protected readonly columns: LineColumn<Row>[] = [
    { key: 'item', header: 'Item or service', type: 'lookup', search: this.lookups.searchItems, display: itemLabel, detail: itemDetail, placeholder: 'Type name or code' },
    { key: 'qty', header: 'Qty', type: 'decimal', width: '110px', precision: 3 },
    { key: 'price', header: 'Price', type: 'decimal', width: '140px', precision: 2 },
    { key: 'amount', header: 'Amount', type: 'readonly', width: '130px', numeric: true, format: (r) => (r.qty && r.price ? formatMoney(dec(r.qty).times(dec(r.price))) : '') },
  ];

  protected readonly rows = signal<Recurring[]>([]);
  protected readonly live = computed(() => this.rows().filter((r) => r.is_active));
  protected readonly due = computed(() => this.live().filter((r) => r.next_date.slice(0, 10) <= today()).length);
  protected readonly failing = computed(() => this.live().filter((r) => r.last_error).length);
  protected readonly made = computed(() => this.rows().reduce((n, r) => n + r.invoices, 0));
  protected readonly error = signal<ProblemDetails | null>(null);
  protected readonly busy = signal(false);
  private readonly warehouses = signal<Warehouse[]>([]);
  protected readonly warehouseOptions = computed(() => warehouseOptionsFor(this.warehouses(), this.ctx.branchId()));

  protected readonly open = signal(false);
  protected readonly name = signal('');
  protected readonly customer = signal<PartyRef | null>(null);
  protected readonly freq = signal<string | null>('monthly');
  protected readonly startDate = signal(today());
  protected readonly endDate = signal('');
  protected readonly warehouseId = signal<string | null>(null);
  protected readonly lines = signal<Row[]>([blank()]);
  protected readonly formError = signal('');

  constructor() {
    this.lookups.warehouses().subscribe({ next: (w) => this.warehouses.set(w), error: () => this.warehouses.set([]) });
    this.load();
  }

  protected load(): void {
    this.error.set(null);
    this.api
      .get<{ items: Recurring[] | null }>('/sales/recurring-invoices', undefined, { silent: true })
      .pipe(map((r) => r.items ?? []))
      .subscribe({ next: (r) => this.rows.set(r), error: (e: unknown) => this.error.set(toProblem(e)) });
  }

  protected frequency(f: string): string {
    return FREQUENCIES.find((x) => x.value === f)?.label ?? f;
  }

  protected start(): void {
    this.name.set('');
    this.customer.set(null);
    this.freq.set('monthly');
    this.startDate.set(today());
    this.endDate.set('');
    this.warehouseId.set(this.warehouseOptions()[0]?.value ?? null);
    this.lines.set([blank()]);
    this.formError.set('');
    this.open.set(true);
  }

  protected save(): void {
    const lines = this.lines()
      .filter((l) => l.item)
      .map((l) => ({ item_id: l.item!.id, qty: l.qty, unit_price: l.price }));
    const p = recurringProblem(this.name(), this.customer()?.id, lines);
    if (p) return this.formError.set(p);
    this.busy.set(true);
    this.formError.set('');
    const body = {
      name: this.name().trim(),
      customer_id: this.customer()!.id,
      warehouse_id: this.warehouseId(),
      frequency: this.freq() ?? 'monthly',
      start_date: this.startDate(),
      end_date: this.endDate(),
      lines,
    };
    this.api.post<Recurring>('/sales/recurring-invoices', clean(body), { silent: true }).subscribe({
      next: (r) => {
        this.busy.set(false);
        this.open.set(false);
        this.toast.success('Saved', `${r.name}: first invoice on ${r.next_date}`);
        this.load();
      },
      error: (e: unknown) => {
        this.busy.set(false);
        const pr = toProblem(e);
        this.formError.set(pr.detail || pr.title);
      },
    });
  }

  protected run(): void {
    this.busy.set(true);
    this.api.post<{ items: RecurringRun[] | null }>('/sales/recurring-invoices/run', { date: today() }, { silent: true }).subscribe({
      next: (r) => {
        this.busy.set(false);
        const runs = r.items ?? [];
        const total = runs.reduce((s, x) => (x.error ? s : s.plus(dec(x.total || '0'))), dec('0'));
        this.toast.success(runSummary(runs), runs.some((x) => !x.error) ? `Total ${formatMoney(trimZeros(total.toString()))}` : '');
        this.load();
      },
      error: (e: unknown) => this.failed(e),
    });
  }

  protected toggle(r: Recurring): void {
    this.api.put<Recurring>(`/sales/recurring-invoices/${r.id}/active`, { active: !r.is_active }, { silent: true }).subscribe({
      next: () => this.load(),
      error: (e: unknown) => this.failed(e),
    });
  }

  private failed(e: unknown): void {
    this.busy.set(false);
    const p = toProblem(e);
    this.toast.error('Could not do that', p.detail || p.title);
  }
}
