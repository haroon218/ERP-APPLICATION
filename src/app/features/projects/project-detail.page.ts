import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { newIdempotencyKey } from '../../core/http/interceptors';
import { ToastService } from '../../core/notify/toast.service';
import { ItemRef, LookupApi, PartyRef, Warehouse, itemDetail, itemLabel, partyDetail, partyLabel, warehouseOptionsFor } from '../../shared/data/lookup.api';
import { AutocompleteComponent, BadgeComponent, ButtonComponent, CardComponent, DecimalInputComponent, DialogComponent, EmptyStateComponent, ErrorStateComponent, FormFieldComponent, InputComponent, LineColumn, LineGridComponent, LineRow, PageHeaderComponent, SelectComponent, SkeletonComponent, newRowId } from '../../shared/ui';
import { rfc3339 } from '../../shared/util/dates';
import { dec, formatMoney } from '../../shared/util/decimal';
import { trimZeros } from '../../shared/util/doc-lines';
import { DayPipe } from '../../shared/pipes/format.pipes';
import { LINKS } from '../reports/link-style';
import { loadState, today } from '../../shared/util/load';
import { Entry, EntryInput, EntryKind, KIND_LABEL, BoqLine, Project, ProjectsApi, billedPct, budgetRows, budgetUsed, entryProblem, retentionOf } from './projects.api';

interface MatRow extends LineRow {
  item: ItemRef | null;
  qty: string;
}
interface TimeRow extends LineRow {
  worker: string;
  qty: string;
  rate: string;
  billRate: string;
}

const blankMat = (): MatRow => ({ _id: newRowId(), item: null, qty: '' });
const blankTime = (): TimeRow => ({ _id: newRowId(), worker: '', qty: '', rate: '', billRate: '' });

const ACTIONS: { kind: EntryKind; label: string }[] = [
  { kind: 'material', label: 'Issue material' },
  { kind: 'subcontract', label: 'Subcontractor bill' },
  { kind: 'labor', label: 'Timesheet' },
  { kind: 'expense', label: 'Other cost' },
  { kind: 'bill', label: 'Progress bill' },
  { kind: 'retention_release', label: 'Release retention' },
  { kind: 'retention_bill', label: 'Bill retention' },
  { kind: 'time_bill', label: 'Bill time and costs' },
];

/**
 * Projects → a project (X11, ADR-0056): what it has billed and cost against the budget, the bill of quantities
 * and everything recorded on it. The buttons record what happens on site; each one posts to the books.
 */
@Component({
  selector: 'erp-project-detail-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, AutocompleteComponent, BadgeComponent, ButtonComponent, CardComponent, DecimalInputComponent, DialogComponent, FormFieldComponent, InputComponent, LineGridComponent, PageHeaderComponent, SelectComponent, EmptyStateComponent, ErrorStateComponent, SkeletonComponent, DayPipe],
  template: `
    @if (project(); as p) {
      <erp-page-header [title]="p.name" [subtitle]="p.code + (p.customer_name ? ' · for ' + p.customer_name : '')" back="/projects" backLabel="Projects">
        <erp-badge header-badge [tone]="p.status === 'open' ? 'success' : 'neutral'">{{ p.status === 'open' ? 'Open' : 'Closed' }}</erp-badge>
        @if (canEdit) {
          <button erp-button type="button" data-toggle-project [loading]="busy() && !open()" (click)="closing.set(true)">{{ p.status === 'open' ? 'Close project' : 'Reopen' }}</button>
          <a erp-button [routerLink]="['/projects', p.id, 'edit']">Edit</a>
        }
        @if (canPost && p.status === 'open' && (p.boq ?? []).length && p.customer_id) {<button erp-button variant="primary" type="button" data-entry="bill" (click)="start('bill')">Progress bill</button>}
      </erp-page-header>

      <div class="kpis">
        <div><b>{{ money(p.contract_value) }}</b><span>Contract</span></div>
        <div><b data-billed>{{ money(p.totals.billed) }}</b><span>Billed{{ billedPart(p) }}</span></div>
        <div><b data-cost>{{ money(p.totals.cost) }}</b><span>Cost{{ usedPart(p) }}</span></div>
        <div [class.bad]="p.totals.profit.startsWith('-')" [class.good]="!p.totals.profit.startsWith('-') && !isZero(p.totals.profit)"><b data-profit>{{ money(p.totals.profit) }}</b><span>Profit so far</span></div>
      </div>
      @if (!isZero(p.totals.unbilled)) {
        <div class="note note-warning act"><span><b data-unbilled>{{ money(p.totals.unbilled) }}</b> of time and costs is not billed to the customer yet.</span>@if (canPost && p.status === 'open') {<button erp-button size="sm" type="button" data-entry="time_bill" (click)="start('time_bill')">Bill time and costs</button>}</div>
      }

      @if (canPost && p.status === 'open') {
        <erp-card class="gap" title="Record on this project">
          <div class="actions">
            @for (a of costs; track a.kind) {<button erp-button type="button" [attr.data-entry]="a.kind" (click)="start(a.kind)">{{ a.label }}</button>}
            <span class="sep"></span>
            <button erp-button type="button" data-entry="retention_bill" [disabled]="isZero(p.totals.retention_receivable)" (click)="start('retention_bill')">Bill retention</button>
            <button erp-button type="button" data-entry="retention_release" [disabled]="isZero(p.totals.retention_payable)" (click)="start('retention_release')">Release retention</button>
          </div>
        </erp-card>
      }

      <div class="doc-split gap">
        <div class="doc-stack">
          <erp-card title="Budget against actual" [flush]="true">
            <div class="wide">
              <table class="erp-table" aria-label="Budget against actual">
                <thead><tr><th>Cost</th><th class="num">Budget</th><th class="num">Actual</th><th class="num">Left</th><th>Used</th></tr></thead>
                <tbody>
                  @for (b of budget(); track b.label) {
                    <tr>
                      <td>{{ b.label }}</td>
                      <td class="num">{{ money(b.budget) }}</td>
                      <td class="num">{{ money(b.actual) }}</td>
                      <td class="num" [class.over]="b.left.startsWith('-')">{{ money(b.left) }}</td>
                      <td class="used">@if (b.used) {<span class="bar" [class.red]="+b.used > 100"><i [style.width.%]="+b.used > 100 ? 100 : +b.used"></i></span>{{ b.used }}%} @else {<span class="muted">No budget</span>}</td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          </erp-card>
          <erp-card title="Bill of quantities" [flush]="true">
            @if ((p.boq ?? []).length) {
              <div class="wide">
                <table class="erp-table" aria-label="Bill of quantities">
                  <thead><tr><th>Work</th><th>Unit</th><th class="num">Quantity</th><th class="num">Rate</th><th class="num">Value</th><th class="num">Billed</th><th class="num">Left</th></tr></thead>
                  <tbody>
                    @for (l of p.boq ?? []; track l.id) {
                      <tr>
                        <td>{{ l.description }}</td>
                        <td>{{ l.uom }}</td>
                        <td class="num">{{ qty(l.qty) }}</td>
                        <td class="num">{{ money(l.rate) }}</td>
                        <td class="num">{{ money(value(l)) }}</td>
                        <td class="num">{{ qty(l.billed_qty ?? '0') }}</td>
                        <td class="num">{{ left(l.qty, l.billed_qty ?? '0') }}</td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            } @else {
              <erp-empty-state title="No bill of quantities" message="Add the work the customer pays for by quantity, and progress bills are made from it.">
                @if (canEdit) {<a erp-button [routerLink]="['/projects', p.id, 'edit']">Add the work</a>}
              </erp-empty-state>
            }
          </erp-card>
        </div>
        <div class="doc-stack">
          <erp-card title="Money held back" [subtitle]="isZero(p.retention_pct) ? '' : trim(p.retention_pct) + '% of every bill'" [flush]="true">
            <ul class="rows">
              <li><span class="muted">By the customer</span><b data-held-in>{{ money(p.totals.retention_receivable) }}</b></li>
              <li><span class="muted">From subcontractors</span><b data-held-out>{{ money(p.totals.retention_payable) }}</b></li>
              @if (!isZero(p.customer_advance)) {<li><span class="muted">Customer paid ahead</span><b data-advance>{{ money(p.customer_advance) }}</b></li>}
            </ul>
          </erp-card>
          <erp-card title="Details" [flush]="true">
            <ul class="rows">
              @if (p.customer_id) {<li><span class="muted">Customer</span><a [routerLink]="['/parties/customers', p.customer_id]">{{ p.customer_name }}</a></li>}
              @if (p.start_date) {<li><span class="muted">Starts</span><b>{{ p.start_date | day }}</b></li>}
              @if (p.end_date) {<li><span class="muted">Ends</span><b>{{ p.end_date | day }}</b></li>}
              <li><span class="muted">Hours worked</span><b>{{ qty(p.totals.hours) }}</b></li>
              @if (p.notes) {<li>{{ p.notes }}</li>}
            </ul>
          </erp-card>
        </div>
      </div>

      @if (canEntries) {
        <erp-card title="What happened on this project" [flush]="true">
          <erp-select card-actions class="kind" [options]="kinds" [value]="only()" (valueChange)="only.set($event)" [clearable]="true" placeholder="Everything" ariaLabel="Show" />
          @if (entries.error(); as err) {
            <erp-error-state [problem]="err" (retry)="loadEntries()" />
          } @else {
            <div class="wide">
              <table class="erp-table" aria-label="Project entries">
                <thead><tr><th>No.</th><th>Date</th><th>What</th><th>Who</th><th>Note</th><th class="num">Amount</th><th class="num">Held back</th></tr></thead>
                <tbody>
                  @for (e of shown(); track e.id) {
                    <tr>
                      <td class="used"><a [routerLink]="['/projects/entries', e.id]">{{ e.doc_no }}</a></td>
                      <td class="used">{{ e.date | day }}</td>
                      <td>{{ kindLabel(e) }}</td>
                      <td>{{ e.party_name || (e.kind === 'labor' ? qty(e.hours) + ' hours' : '') }}</td>
                      <td>{{ e.description }} @if (!isZero(e.billable_amount)) {<erp-badge [tone]="e.billed ? 'success' : 'warning'">{{ e.billed ? 'Billed' : 'To bill ' + money(e.billable_amount) }}</erp-badge>}</td>
                      <td class="num">{{ money(e.amount) }}</td>
                      <td class="num">{{ isZero(e.retention) ? '' : money(e.retention) }}</td>
                    </tr>
                  } @empty {
                    <tr><td colspan="7" class="muted">{{ entries.loading() ? 'Loading…' : only() ? 'Nothing of this kind.' : 'Nothing recorded yet. Use the buttons above as things happen on site.' }}</td></tr>
                  }
                </tbody>
              </table>
            </div>
          }
        </erp-card>
      }

      <erp-dialog [title]="title()" [(visible)]="open" [side]="true" [width]="wide()">
        <div class="stack">
          <erp-form-field label="Date"><erp-input type="date" [(value)]="date" ariaLabel="Date" /></erp-form-field>
          @switch (kind()) {
            @case ('material') {
              <erp-form-field label="From warehouse"><erp-select [options]="warehouseOptions()" [(value)]="warehouseId" ariaLabel="Warehouse" /></erp-form-field>
            }
            @case ('expense') {
              <erp-form-field label="Spent on" [required]="true"><erp-input [(value)]="note" ariaLabel="Spent on" /></erp-form-field>
              <erp-form-field label="Amount" [required]="true"><erp-decimal-input [(value)]="amount" [precision]="2" ariaLabel="Amount" /></erp-form-field>
              <erp-form-field label="Paid from"><erp-select [options]="paidFromOptions" [(value)]="paidFrom" ariaLabel="Paid from" /></erp-form-field>
              @if (p.customer_id) {
                <label class="line"><button type="button" class="sw" role="switch" data-billable [attr.aria-checked]="billable()" aria-label="Bill this to the customer" (click)="billable.set(!billable())"><i></i></button><span>Bill this to the customer<small>It goes on the next bill of time and costs.</small></span></label>
              }
            }
            @case ('retention_bill') {
              <erp-form-field label="Amount" [required]="true" [hint]="'The customer holds ' + money(p.totals.retention_receivable) + '.'">
                <erp-decimal-input [(value)]="amount" [precision]="2" ariaLabel="Amount" />
              </erp-form-field>
            }
            @case ('subcontract') {
              <erp-form-field label="Subcontractor" [required]="true">
                <erp-autocomplete [search]="lookups.searchVendors" [display]="partyLabel" [detail]="partyDetail" [(selected)]="vendor" ariaLabel="Subcontractor" />
              </erp-form-field>
              <erp-form-field label="Bill amount" [required]="true" [hint]="heldHint(p)">
                <erp-decimal-input [(value)]="amount" [precision]="2" ariaLabel="Amount" />
              </erp-form-field>
              <erp-form-field label="For"><erp-input [(value)]="note" ariaLabel="For" /></erp-form-field>
            }
            @case ('retention_release') {
              <erp-form-field label="Subcontractor" [required]="true">
                <erp-autocomplete [search]="lookups.searchVendors" [display]="partyLabel" [detail]="partyDetail" [(selected)]="vendor" ariaLabel="Subcontractor" />
              </erp-form-field>
              <erp-form-field label="Amount now owed" [required]="true" [hint]="'Held from subcontractors: ' + money(p.totals.retention_payable) + '.'">
                <erp-decimal-input [(value)]="amount" [precision]="2" ariaLabel="Amount" />
              </erp-form-field>
            }
          }
        @switch (kind()) {
          @case ('material') {
            <erp-line-grid [columns]="matColumns" [rows]="mats()" (rowsChange)="mats.set($event)" [newRow]="newMat" />
            <p class="muted">The material leaves stock at its cost and becomes a cost of the project.</p>
          }
          @case ('labor') {
            <erp-line-grid [columns]="timeColumns" [rows]="times()" (rowsChange)="times.set($event)" [newRow]="newTime" />
            <p class="muted">Hours at the rate become labour cost of the project. Wages are still paid through payroll or expenses. Give a bill rate to charge the hours to the customer.</p>
          }
          @case ('time_bill') {
            <p class="sum" data-time-bill-sum>Bill {{ money(p.totals.unbilled) }} to {{ p.customer_name || 'the customer' }}</p>
            <p class="muted">Every timesheet hour with a bill rate and every cost marked "bill to the customer" that is not billed yet goes on this bill.
              @if (!isZero(p.customer_advance)) { The customer has paid {{ money(p.customer_advance) }} ahead; it is used first.}</p>
          }
          @case ('bill') {
            <table class="erp-table" aria-label="Work done">
              <thead><tr><th>Work</th><th class="num">Left to bill</th><th class="num">Rate</th><th class="num">Done now</th></tr></thead>
              <tbody>
                @for (l of p.boq ?? []; track l.id; let i = $index) {
                  <tr>
                    <td>{{ l.description }} <span class="muted">({{ l.uom }})</span></td>
                    <td class="num">{{ left(l.qty, l.billed_qty ?? '0') }}</td>
                    <td class="num">{{ money(l.rate) }}</td>
                    <td class="num done"><erp-decimal-input [value]="doneAt(i)" (valueChange)="setDone(i, $event)" [precision]="3" [ariaLabel]="'Done now ' + l.description" /></td>
                  </tr>
                }
              </tbody>
            </table>
            <p class="sum" data-bill-sum>Bill {{ money(billTotal()) }} · held back {{ money(billHeld()) }} · the customer owes {{ money(billDue()) }}</p>
          }
        }
          @if (asksNote()) {
            <erp-form-field label="Note"><erp-input [(value)]="note" ariaLabel="Note" /></erp-form-field>
          }
          @if (error()) {<div class="note note-danger" role="alert">{{ error() }}</div>}
        </div>
        <div dialog-footer>
          <button erp-button type="button" (click)="open.set(false)">Go back</button>
          <button erp-button variant="primary" type="button" data-post-entry [loading]="busy()" (click)="post()">Save</button>
        </div>
      </erp-dialog>
      <erp-dialog [title]="p.status === 'open' ? 'Close this project?' : 'Open this project again?'" [(visible)]="closing" width="460px">
        <p class="muted">{{ p.status === 'open' ? 'Nothing more can be recorded on it. Its figures stay, and you can open it again.' : 'Costs and bills can be recorded on it again.' }}</p>
        <div dialog-footer>
          <button erp-button type="button" (click)="closing.set(false)">Go back</button>
          <button erp-button variant="primary" type="button" data-confirm-toggle [loading]="busy()" (click)="toggle(p)">{{ p.status === 'open' ? 'Close the project' : 'Open again' }}</button>
        </div>
      </erp-dialog>
    } @else if (failedLoad(); as err) {
      <erp-page-header title="Project" back="/projects" backLabel="Projects" />
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else {
      <erp-page-header title="Project" back="/projects" backLabel="Projects" />
      <erp-card><erp-skeleton [lines]="6" height="28px" /></erp-card>
    }
  `,
  styles: [LINKS, `
    .gap { display: block; margin-block-end: var(--sp-4); }
    .doc-split.gap { display: grid; }
    .act { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 8px 16px; margin-block-end: var(--sp-4); }
    .actions { display: flex; flex-wrap: wrap; gap: var(--sp-2); }
    .sep { width: 1px; background: var(--border); margin-inline: 4px; }
    .wide { overflow-x: auto; }
    .rows b { font-weight: 500; }
    .kind { width: 200px; }
    .used { white-space: nowrap; }
    .bar { display: inline-block; width: 80px; height: 6px; margin-inline-end: 8px; border-radius: 3px; background: var(--border); vertical-align: middle; overflow: hidden; }
    .bar i { display: block; height: 100%; background: var(--brand-500); }
    .bar.red i { background: var(--danger); }
    .over { color: var(--danger); }
    .done { width: 150px; }
    .stack { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--sp-3); }
    .stack p { margin: 0; }
    .line { display: flex; gap: 12px; align-items: flex-start; }
    .line small { display: block; color: var(--text-muted); }
    .sum { font-weight: 600; }
  `],
})
export class ProjectDetailPage {
  private readonly api = inject(ProjectsApi);
  protected readonly lookups = inject(LookupApi);
  private readonly ctx = inject(ContextStore);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);
  protected readonly canEdit = this.auth.can('projects.project.edit');
  protected readonly canPost = this.auth.can('projects.entry.create');
  protected readonly canEntries = this.auth.can('projects.entry.view');
  protected readonly costs = ACTIONS.slice(0, 4);
  protected readonly kinds = (Object.keys(KIND_LABEL) as EntryKind[]).map((value) => ({ value, label: KIND_LABEL[value] }));
  protected readonly trim = trimZeros;
  protected readonly partyLabel = partyLabel;
  protected readonly partyDetail = partyDetail;
  protected readonly newMat = blankMat;
  protected readonly newTime = blankTime;
  protected readonly paidFromOptions = [
    { value: 'cash', label: 'Cash' },
    { value: 'bank', label: 'Bank' },
  ];
  protected readonly matColumns: LineColumn<MatRow>[] = [
    { key: 'item', header: 'Material', type: 'lookup', search: this.lookups.searchItems, display: itemLabel, detail: itemDetail, placeholder: 'Type name or code' },
    { key: 'qty', header: 'Qty', type: 'decimal', width: '140px', precision: 3 },
    { key: 'uom', header: 'Unit', type: 'readonly', width: '80px', format: (r) => r.item?.base_uom_code ?? '' },
  ];
  protected readonly timeColumns: LineColumn<TimeRow>[] = [
    { key: 'worker', header: 'Who worked', type: 'text', placeholder: 'Name or trade' },
    { key: 'qty', header: 'Hours', type: 'decimal', width: '120px', precision: 2 },
    { key: 'rate', header: 'Cost per hour', type: 'decimal', width: '130px', precision: 2 },
    { key: 'billRate', header: 'Bill rate', type: 'decimal', width: '130px', precision: 2 },
    { key: 'amount', header: 'Amount', type: 'readonly', width: '130px', numeric: true, format: (r) => (r.qty && r.rate ? formatMoney(dec(r.qty).times(dec(r.rate))) : '') },
  ];

  /** Route parameter. */
  readonly id = input.required<string>();

  protected readonly project = signal<Project | null>(null);
  protected readonly failedLoad = signal<ProblemDetails | null>(null);
  protected readonly entries = loadState<Entry[]>([]);
  protected readonly only = signal<EntryKind | null>(null);
  protected readonly shown = computed(() => (this.entries.data() ?? []).filter((e) => !this.only() || e.kind === this.only()));
  protected readonly closing = signal(false);
  protected readonly budget = computed(() => {
    const p = this.project();
    return p ? budgetRows(p) : [];
  });
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  private readonly warehouses = signal<Warehouse[]>([]);
  protected readonly warehouseOptions = computed(() => warehouseOptionsFor(this.warehouses(), this.ctx.branchId()));

  protected readonly open = signal(false);
  protected readonly kind = signal<EntryKind>('material');
  protected readonly title = computed(() => ACTIONS.find((a) => a.kind === this.kind())?.label ?? '');
  /** Kinds whose fields do not already ask what it was for. */
  protected readonly asksNote = computed(() => this.kind() !== 'expense' && this.kind() !== 'subcontract');
  protected readonly wide = computed(() => (['material', 'labor', 'bill'].includes(this.kind()) ? '780px' : '460px'));
  protected readonly date = signal(today());
  protected readonly warehouseId = signal<string | null>(null);
  protected readonly vendor = signal<PartyRef | null>(null);
  protected readonly amount = signal('');
  protected readonly note = signal('');
  protected readonly paidFrom = signal<string | null>('cash');
  protected readonly billable = signal(false);
  protected readonly mats = signal<MatRow[]>([blankMat()]);
  protected readonly times = signal<TimeRow[]>([blankTime()]);
  protected readonly done = signal<string[]>([]);
  protected readonly billTotal = computed(() => {
    const boq = this.project()?.boq ?? [];
    return this.done()
      .reduce((sum, q, i) => (q && boq[i] ? sum.plus(dec(q).times(dec(boq[i].rate))) : sum), dec('0'))
      .toString();
  });
  protected readonly billHeld = computed(() => retentionOf(this.billTotal(), this.project()?.retention_pct ?? '0'));
  protected readonly billDue = computed(() => dec(this.billTotal()).minus(dec(this.billHeld())).toString());
  private key = newIdempotencyKey();

  constructor() {
    this.lookups.warehouses().subscribe({ next: (w) => this.warehouses.set(w), error: () => this.warehouses.set([]) });
    effect(() => {
      this.id();
      untracked(() => this.load());
    });
  }

  protected load(): void {
    this.failedLoad.set(null);
    this.api.get(this.id()).subscribe({ next: (p) => this.project.set(p), error: (e: unknown) => this.failedLoad.set(toProblem(e)) });
    this.loadEntries();
  }

  protected loadEntries(): void {
    if (this.canEntries) this.entries.run(this.api.entries(this.id()));
  }

  protected value(l: BoqLine): string {
    return dec(l.qty || '0').times(dec(l.rate || '0')).toString();
  }

  protected billedPart(p: Project): string {
    const n = billedPct(p);
    return n === null ? '' : ` · ${n}% of the contract`;
  }

  protected usedPart(p: Project): string {
    const n = budgetUsed(p);
    return n === null ? '' : ` · ${n}% of the budget`;
  }

  protected money(v: string): string {
    return formatMoney(v);
  }

  protected qty(v: string): string {
    return trimZeros(v);
  }

  protected left(qty: string, billed: string): string {
    return trimZeros(dec(qty).minus(dec(billed)).toString());
  }

  protected isZero(v: string): boolean {
    return dec(v || '0').eq(0);
  }

  protected kindLabel(e: Entry): string {
    return KIND_LABEL[e.kind] ?? e.kind;
  }

  protected heldHint(p: Project): string {
    return this.amount() && !this.isZero(p.retention_pct) ? `${formatMoney(retentionOf(this.amount(), p.retention_pct))} is held back (${trimZeros(p.retention_pct)}%).` : '';
  }

  protected doneAt(i: number): string {
    return this.done()[i] || '';
  }

  protected setDone(i: number, v: string): void {
    const next = [...this.done()];
    next[i] = v;
    this.done.set(next);
  }

  protected start(kind: EntryKind): void {
    const p = this.project();
    this.kind.set(kind);
    this.date.set(today());
    this.warehouseId.set(p?.warehouse_id ?? this.warehouseOptions()[0]?.value ?? null);
    this.vendor.set(null);
    this.amount.set(kind === 'retention_bill' && p && !this.isZero(p.totals.retention_receivable) ? trimZeros(p.totals.retention_receivable) : '');
    this.note.set('');
    this.paidFrom.set('cash');
    this.billable.set(false);
    this.mats.set([blankMat()]);
    this.times.set([blankTime()]);
    this.done.set([]);
    this.error.set('');
    this.key = newIdempotencyKey();
    this.open.set(true);
  }

  private body(): EntryInput {
    const kind = this.kind();
    const e: EntryInput = { kind, date: rfc3339(this.date()) };
    switch (kind) {
      case 'material':
        e.warehouse_id = this.warehouseId() ?? undefined;
        e.lines = this.mats()
          .filter((m) => m.item)
          .map((m) => ({ item_id: m.item!.id, qty: m.qty }));
        break;
      case 'labor':
        e.lines = this.times()
          .filter((t) => t.worker.trim() || t.qty)
          .map((t) => ({ worker: t.worker.trim(), qty: t.qty, rate: t.rate, bill_rate: t.billRate }));
        break;
      case 'bill':
        e.lines = (this.project()?.boq ?? []).map((l, i) => ({ boq_line_id: l.id, qty: this.done()[i] ?? '' })).filter((l) => l.qty !== '');
        break;
      case 'subcontract':
        e.party_id = this.vendor()?.id;
        e.amount = this.amount();
        e.description = this.note().trim();
        break;
      case 'retention_release':
        e.party_id = this.vendor()?.id;
        e.amount = this.amount();
        break;
      case 'expense':
        e.amount = this.amount();
        e.description = this.note().trim();
        e.paid_from = this.paidFrom() ?? 'cash';
        if (this.billable()) e.billable = true;
        break;
      case 'retention_bill':
        e.amount = this.amount();
        break;
    }
    if (this.asksNote() && this.note().trim()) e.description = this.note().trim();
    return e;
  }

  protected post(): void {
    const body = this.body();
    const p = entryProblem(body);
    if (p) return this.error.set(p);
    this.busy.set(true);
    this.error.set('');
    this.api.addEntry(this.id(), body, this.key).subscribe({
      next: (e) => {
        this.busy.set(false);
        this.open.set(false);
        this.toast.success(`${e.doc_no} saved`, `${KIND_LABEL[e.kind]}: ${formatMoney(e.amount)}`);
        this.load();
      },
      error: (err: unknown) => this.failed(err),
    });
  }

  protected toggle(p: Project): void {
    this.busy.set(true);
    this.error.set('');
    const { code, name, customer_id, warehouse_id, start_date, end_date, contract_value, retention_pct, budget, notes } = p;
    this.api
      .update(p.id, { code, name, customer_id, warehouse_id, start_date, end_date, contract_value, retention_pct, budget, notes, status: p.status === 'open' ? 'closed' : 'open' })
      .subscribe({
        next: () => {
          this.busy.set(false);
          this.closing.set(false);
          this.load();
        },
        error: (err: unknown) => this.failed(err),
      });
  }

  private failed(e: unknown): void {
    this.busy.set(false);
    const p = toProblem(e);
    if (p.status >= 400 && p.status < 500) this.key = newIdempotencyKey();
    this.closing.set(false);
    if (this.open()) this.error.set(p.detail || p.title);
    else this.toast.error('Could not save', p.detail || p.title);
  }
}
