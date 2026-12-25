import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { catchError, forkJoin, of } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { ProblemDetails } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { ItemRef, LookupApi, LotRef, Warehouse } from '../../shared/data/lookup.api';
import { DayPipe, MoneyPipe, QtyPipe } from '../../shared/pipes/format.pipes';
import { BadgeComponent, ButtonComponent, CardComponent, DecimalInputComponent, DialogComponent, EmptyStateComponent, ErrorStateComponent, FormFieldComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent, SelectComponent, SkeletonComponent, StatusStepperComponent } from '../../shared/ui';
import { opt } from '../../shared/util/body';
import { rfc3339 } from '../../shared/util/dates';
import { dec, formatMoney, formatQty, toQtyString } from '../../shared/util/decimal';
import { trimZeros } from '../../shared/util/doc-lines';
import { loadState, today } from '../../shared/util/load';
import { statusLabel, statusTone } from '../../shared/util/status';
import { submitState } from '../../shared/util/submit';
import { LINKS } from '../reports/link-style';
import { MakeApi, WorkOrderTrace, hasId } from './make.api';
import { CompleteRequest, IssueRequest, MfgApi, WORK_ORDER_STEPS, WorkOrder, WorkOrderOperation, madePct, materialsToIssue, workOrderActions } from './mfg.api';
import { ShopfloorApi } from './shopfloor.api';

interface IssueRow {
  item_id: string;
  uom: string;
  qty: string;
  lot_id?: string | null;
}

/** POST /issues body: rows with a quantity above zero, date RFC 3339. */
export function issueBody(date: string, rows: IssueRow[]): IssueRequest {
  return {
    date: rfc3339(date),
    lines: rows.filter((r) => r.qty !== '' && dec(r.qty).gt(0)).map((r) => ({ item_id: r.item_id, ...(r.lot_id ? { lot_id: r.lot_id } : {}), qty: toQtyString(r.qty) })),
  };
}

/** POST /completions body. */
export function completeBody(date: string, qty: string, scrap: string, lotNo: string, expiry: string, final: boolean): CompleteRequest {
  return {
    date: rfc3339(date),
    qty: toQtyString(qty),
    scrap_qty: scrap !== '' && dec(scrap).gt(0) ? toQtyString(scrap) : undefined,
    lot_no: opt(lotNo),
    expiry_date: rfc3339(expiry) || undefined,
    final: final || undefined,
  };
}

type Panel = 'issue' | 'time' | 'output' | 'inspect';
type Ask = 'release' | 'cancel' | 'close';

const ASK: Record<Ask, { label: string; text: string }> = {
  release: { label: 'Release to the floor', text: 'Parts can be issued and output recorded once the work order is released.' },
  cancel: { label: 'Cancel work order', text: 'Only an order with no parts issued and nothing made can be cancelled.' },
  close: { label: 'Close work order', text: 'Work in progress is cleared and any cost left over is booked as a variance. This cannot be undone.' },
};

const PANELS: Record<Panel, string> = { issue: 'Issue parts', time: 'Record time', output: 'Record output', inspect: 'Quality check' };

/** One work order: parts, steps, output, quality and cost. The next thing to do is the main button. */
@Component({
  selector: 'erp-work-order-detail-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, DayPipe, MoneyPipe, QtyPipe, BadgeComponent, ButtonComponent, CardComponent, DecimalInputComponent, DialogComponent, EmptyStateComponent, ErrorStateComponent, FormFieldComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent, SelectComponent, SkeletonComponent, StatusStepperComponent],
  template: `
    @if (state.error(); as err) {
      <erp-page-header title="Work order" back="/make/work-orders" backLabel="Work orders" />
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (!state.data()) {
      <erp-page-header title="Work order" back="/make/work-orders" backLabel="Work orders" />
      <erp-card><erp-skeleton [lines]="6" height="24px" /></erp-card>
    } @else {
      @let w = state.data()!;
      <erp-page-header [title]="'Work order ' + w.doc_no" [subtitle]="trim(w.qty_planned) + ' × ' + name(w.item_id)" back="/make/work-orders" backLabel="Work orders">
        <erp-badge header-badge [tone]="tone(w.status)">{{ label(w.status) }}</erp-badge>
        @if (may('cancel')) {<button erp-button variant="danger" type="button" (click)="ask('cancel')">Cancel</button>}
        @if (can('issue') && issueRows().length) {<button erp-button type="button" data-issue (click)="show('issue')">Issue parts</button>}
        @if (can('operation') && ops().length) {<button erp-button type="button" (click)="show('time')">Record time</button>}
        @if (can('complete')) {<button erp-button variant="primary" type="button" data-output (click)="show('output')">Record output</button>}
        @if (may('release')) {<button erp-button variant="primary" type="button" (click)="ask('release')">Release to the floor</button>}
        @if (may('close')) {<button erp-button variant="primary" type="button" (click)="ask('close')">Close work order</button>}
      </erp-page-header>

      <div class="doc-stack">
        <erp-problem-note [problem]="actionError()" />
        @if (qcPending(); as pending) {
          <div class="note note-warning qc"><span>{{ pending }} made and waiting for a quality check. They cannot be sold or used until they pass.</span><button erp-button size="sm" type="button" (click)="show('inspect')">Check now</button></div>
        }
        <erp-card><erp-status-stepper [steps]="steps" [current]="w.status" /></erp-card>
        <div class="kpis">
          <div><b>{{ w.qty_done | qty }} <small>of {{ trim(w.qty_planned) }}</small></b><span>Made · {{ pct() }}%</span></div>
          <div [class.warn]="positive(w.qty_scrap)"><b>{{ w.qty_scrap | qty }}</b><span>Scrapped</span></div>
          <div><b>{{ inProgress() | money }}</b><span>Cost still in progress</span></div>
          <div><b>{{ w.actual_cost | money }}</b><span>Actual cost of what was made</span></div>
          <div [class.bad]="positive(w.variance)" [class.good]="negative(w.variance)"><b>{{ w.variance | money }}</b><span>Over the standard</span></div>
        </div>

        <div class="doc-split">
          <div class="doc-stack">
            <erp-card title="Parts" [subtitle]="w.backflush ? 'Taken from stock by themselves when output is recorded.' : 'Issued by hand.'" [flush]="true">
              @if (!(w.materials ?? []).length) {
                <p class="pad muted">This work order has no parts.</p>
              } @else {
                <div class="wide">
                  <table class="erp-table">
                    <thead><tr><th>Part</th><th class="num">Needed</th><th class="num">Used</th>@if (live()) {<th class="num">In stock</th>}<th class="num">Cost used</th><th></th></tr></thead>
                    <tbody>
                      @for (m of w.materials ?? []; track m.item_id) {
                        <tr>
                          <td><a [routerLink]="['/items', m.item_id]">{{ name(m.item_id) }}</a></td>
                          <td class="num">{{ m.qty_required | qty: 3 : m.uom }}</td>
                          <td class="num">{{ m.qty_issued | qty: 3 : m.uom }}</td>
                          @if (live()) {<td class="num">{{ onHand(m.item_id) }}</td>}
                          <td class="num">{{ m.cost_issued | money }}</td>
                          <td>@if (issuedAll(m.qty_required, m.qty_issued)) {<erp-badge tone="success">Issued</erp-badge>} @else if (live() && short(m.item_id, m.qty_required, m.qty_issued)) {<erp-badge tone="danger">Not enough</erp-badge>}</td>
                        </tr>
                      }
                    </tbody>
                  </table>
                </div>
              }
            </erp-card>

            @if (ops().length) {
              <erp-card title="Steps" [flush]="true">
                <div class="wide">
                  <table class="erp-table">
                    <thead><tr><th>Step</th><th>Work center</th><th class="num">Planned min</th><th class="num">Actual min</th><th></th></tr></thead>
                    <tbody>
                      @for (o of ops(); track o.seq) {
                        <tr>
                          <td>{{ o.seq }}</td>
                          <td>{{ centers()[o.work_center_id] || '—' }}</td>
                          <td class="num">{{ o.planned_minutes | qty: 0 }}</td>
                          <td class="num" [class.over]="over(o)">{{ o.actual_minutes | qty: 0 }}</td>
                          <td><erp-badge [tone]="tone(o.status)">{{ label(o.status) }}</erp-badge></td>
                        </tr>
                      }
                    </tbody>
                  </table>
                </div>
              </erp-card>
            }

            <erp-card title="Made so far" [flush]="true">
              @if (trace.error(); as err) {
                <erp-error-state [problem]="err" (retry)="readTrace()" />
              } @else if (!(trace.data()?.outputs ?? []).length) {
                @if (trace.loading()) {<div class="pad"><erp-skeleton [lines]="2" height="20px" /></div>} @else {
                  <erp-empty-state title="Nothing made yet" [message]="w.status === 'planned' ? 'Release the order to start.' : 'Record output as it comes off the floor: all at once or bit by bit.'" />
                }
              } @else {
                <div class="wide">
                  <table class="erp-table">
                    <thead><tr><th>Record</th><th>Date</th><th>Lot</th><th class="num">Qty</th><th class="num">Cost</th></tr></thead>
                    <tbody>
                      @for (o of trace.data()?.outputs ?? []; track $index) {
                        <tr>
                          <td>@if (canHistory && o.transformation_id) {<a [routerLink]="['/make/history', o.transformation_id]">{{ o.doc_no }}</a>} @else {{{ o.doc_no }}}</td>
                          <td>{{ o.date ? (o.date | day) : '' }}</td>
                          <td>{{ o.lot_no }}</td>
                          <td class="num">{{ o.qty | qty }}</td>
                          <td class="num">{{ o.cost | money }}</td>
                        </tr>
                      }
                    </tbody>
                  </table>
                </div>
              }
            </erp-card>

            @if (sources().length) {
              <erp-card title="Where the material came from" subtitle="The lots that went in, and how each came into stock." [flush]="true">
                <ul class="rows trace">
                  @for (m of sources(); track $index) {
                    <li>
                      <div><b>{{ m.item_name }}</b> @if (m.lot_no) {<a routerLink="/make/trace" [queryParams]="{ item_id: m.item_id, lot_id: m.lot_id }">{{ m.lot_no }}</a>}<span class="muted">{{ m.qty | qty }} · {{ m.cost | money }}</span></div>
                      @for (r of m.receipts ?? []; track $index) {<small class="muted">{{ move(r.move_type) }} {{ r.date | day }}{{ r.party_name ? ' from ' + r.party_name : '' }}, {{ trim(r.qty) }}</small>}
                      @for (x of m.made_from ?? []; track $index) {<small class="muted">Made from {{ x.item_name }} {{ x.lot_no }}{{ x.doc_no ? ' on ' + x.doc_no : '' }}</small>}
                    </li>
                  }
                </ul>
              </erp-card>
            }
          </div>

          <div class="doc-stack">
            <erp-card title="Details" [flush]="true">
              <ul class="rows">
                <li><span class="muted">Item</span><a [routerLink]="['/items', w.item_id]">{{ name(w.item_id) }}</a></li>
                <li><span class="muted">Date</span><b>{{ w.date | day }}</b></li>
                <li><span class="muted">Warehouse</span><b>{{ warehouse() }}</b></li>
                @if (canRecipe && known(w.bom_id)) {<li><span class="muted">Recipe</span><a [routerLink]="['/make/recipes', w.bom_id]">Open</a></li>}
              </ul>
            </erp-card>
            <erp-card title="Cost">
              <dl class="totals">
                <dt>Standard, for {{ trim(w.qty_planned) }}</dt><dd>{{ w.standard_cost | money }}</dd>
                <dt>Went into the work</dt><dd>{{ w.wip_issued | money }}</dd>
                <dt>Came out as goods</dt><dd>{{ w.wip_relieved | money }}</dd>
                @if (positive(w.wip_returned || '0')) {<dt>Back to stock</dt><dd>{{ w.wip_returned || '0' | money }}</dd>}
                <dt class="grand">In progress</dt><dd class="grand">{{ inProgress() | money }}</dd>
              </dl>
            </erp-card>
            @if (w.qc_required) {
              <erp-card title="Quality" [flush]="true">
                <ul class="rows">
                  <li><span class="muted">Waiting</span><b>{{ w.qty_qc_pending || '0' | qty }}</b></li>
                  <li><span class="muted">Passed</span><b>{{ w.qty_qc_accepted || '0' | qty }}</b></li>
                  <li><span class="muted">Rejected</span><b>{{ w.qty_qc_rejected || '0' | qty }}</b></li>
                </ul>
              </erp-card>
            }
          </div>
        </div>
      </div>
    }

    <erp-dialog [title]="titles[panel()]" [(visible)]="panelOpen" [side]="true" width="500px">
      <div class="form">
        <erp-problem-note [problem]="submit.problem()" />
        @switch (panel()) {
          @case ('issue') {
            <p class="muted">The parts leave the warehouse and their cost goes into this order.</p>
            <erp-form-field label="Date"><erp-input type="date" [(value)]="date" ariaLabel="Issue date" /></erp-form-field>
            @for (r of issueRows(); track r.item_id; let i = $index) {
              <div class="part">
                <erp-form-field [label]="name(r.item_id)" [hint]="onHand(r.item_id) ? onHand(r.item_id) + ' in stock' : ''">
                  <erp-decimal-input [precision]="6" [suffix]="r.uom" [value]="r.qty" (valueChange)="patchIssue(i, { qty: $event || '' })" [ariaLabel]="'Issue ' + name(r.item_id)" />
                </erp-form-field>
                @if (lotsOf(r.item_id).length) {
                  <erp-form-field label="Lot"><erp-select [options]="lotsOf(r.item_id)" [value]="r.lot_id ?? null" (valueChange)="patchIssue(i, { lot_id: $event })" [clearable]="true" placeholder="Oldest first" [ariaLabel]="'Lot of ' + name(r.item_id)" /></erp-form-field>
                }
              </div>
            }
            @if (submit.errors()['lines']; as m) {<div class="note note-danger" role="alert">{{ m }}</div>}
          }
          @case ('time') {
            <erp-form-field label="Step" [required]="true" [error]="submit.errors()['seq']"><erp-select [options]="opOptions()" [value]="opSeq()" (valueChange)="opSeq.set($event)" ariaLabel="Step" /></erp-form-field>
            <erp-form-field label="Minutes worked" [required]="true" hint="Added to the time already recorded." [error]="submit.errors()['minutes']"><erp-decimal-input [(value)]="opMinutes" [precision]="2" suffix="min" ariaLabel="Minutes worked" /></erp-form-field>
            <label class="line"><button type="button" class="sw" role="switch" [attr.aria-checked]="opDone()" aria-label="Step finished" (click)="opDone.set(!opDone())"><i></i></button><span>This step is finished</span></label>
          }
          @case ('output') {
            <erp-form-field label="Good units made" [required]="true" [error]="submit.errors()['qty']"><erp-decimal-input [(value)]="doneQty" [precision]="6" [suffix]="unit()" ariaLabel="Good units made" /></erp-form-field>
            <erp-form-field label="Scrapped" hint="Made and thrown away. Their cost stays on the good units."><erp-decimal-input [(value)]="scrapQty" [precision]="6" [suffix]="unit()" ariaLabel="Scrapped" /></erp-form-field>
            <erp-form-field label="Date"><erp-input type="date" [(value)]="date" ariaLabel="Output date" /></erp-form-field>
            @if (product()?.tracking === 'lot') {
              <erp-form-field label="Lot number" hint="Empty = numbered automatically."><erp-input [(value)]="lotNo" ariaLabel="Lot number" /></erp-form-field>
              @if (product()?.has_expiry) {<erp-form-field label="Expiry date"><erp-input type="date" [(value)]="expiry" ariaLabel="Expiry date" /></erp-form-field>}
            }
            <label class="line"><button type="button" class="sw" role="switch" [attr.aria-checked]="final()" aria-label="Last output" (click)="final.set(!final())"><i></i></button><span>Nothing more will be made<small>The order is done, even below the plan.</small></span></label>
          }
          @case ('inspect') {
            <p class="muted">{{ qcPending() }} waiting. Passed units can be sold and used; rejected ones go to damaged stock.</p>
            @if (qcLots().length) {
              <erp-form-field label="Lot" [required]="true" [error]="submit.errors()['lot']"><erp-select [options]="qcLots()" [value]="qcLot()" (valueChange)="qcLot.set($event)" ariaLabel="Lot checked" /></erp-form-field>
            }
            <erp-form-field label="Passed" [error]="submit.errors()['qty']"><erp-decimal-input [(value)]="qcAccept" [precision]="6" ariaLabel="Passed" /></erp-form-field>
            <erp-form-field label="Rejected"><erp-decimal-input [(value)]="qcReject" [precision]="6" ariaLabel="Rejected" /></erp-form-field>
            <erp-form-field label="Note"><erp-input [(value)]="qcNotes" placeholder="What was found" ariaLabel="Inspection notes" /></erp-form-field>
          }
        }
      </div>
      <div dialog-footer>
        <button erp-button type="button" (click)="panelOpen.set(false)">Go back</button>
        <button erp-button variant="primary" type="button" data-panel-save [loading]="submit.saving()" (click)="save()">{{ titles[panel()] }}</button>
      </div>
    </erp-dialog>

    <erp-dialog [title]="asked() ? words[asked()!].label : ''" [(visible)]="askOpen" width="480px">
      @if (asked(); as a) {
        <div class="form">
          <p class="muted">{{ words[a].text }}</p>
          <erp-problem-note [problem]="submit.problem()" />
          @if (a === 'close') {
            <erp-form-field label="Date"><erp-input type="date" [(value)]="date" ariaLabel="Close date" /></erp-form-field>
            @if (positive(inProgress())) {
              <erp-form-field label="Parts issued but not used" [hint]="money(inProgress()) + ' is still in progress.'"><erp-select [options]="leftovers" [value]="leftover()" (valueChange)="leftover.set($event ?? 'return')" ariaLabel="Unused parts" /></erp-form-field>
            }
          }
        </div>
      }
      <div dialog-footer>
        <button erp-button type="button" (click)="askOpen.set(false)">Go back</button>
        @if (asked(); as a) {<button erp-button [variant]="a === 'cancel' ? 'danger' : 'primary'" type="button" data-confirm [loading]="submit.saving()" (click)="confirm()">{{ words[a].label }}</button>}
      </div>
    </erp-dialog>
  `,
  styles: [LINKS, `
    .pad { padding: 12px 18px; margin: 0; }
    .wide { overflow-x: auto; }
    .qc { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 8px 16px; }
    .rows b { font-weight: 500; }
    .trace li { display: grid; gap: 2px; }
    .trace li div { display: flex; flex-wrap: wrap; gap: 4px 10px; }
    .over { color: var(--danger); }
    .form { display: grid; gap: var(--sp-3); }
    .form p { margin: 0; }
    .part { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: var(--sp-3); }
    .line { display: flex; gap: 12px; align-items: flex-start; }
    .line small { display: block; color: var(--text-muted); }
  `],
})
export class WorkOrderDetailPage {
  private readonly api = inject(MfgApi);
  private readonly makes = inject(MakeApi);
  private readonly lookups = inject(LookupApi);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);

  readonly id = input.required<string>();

  protected readonly state = loadState<WorkOrder>();
  protected readonly trace = loadState<WorkOrderTrace>();
  protected readonly steps: string[] = WORK_ORDER_STEPS;
  protected readonly titles = PANELS;
  protected readonly words = ASK;
  protected readonly tone = statusTone;
  protected readonly label = statusLabel;
  protected readonly trim = trimZeros;
  protected readonly known = hasId;
  protected readonly canRecipe = this.auth.can('mfg.bom.view');
  protected readonly canHistory = this.auth.can('mfg.assembly.view');
  protected readonly leftovers = [
    { value: 'return' as const, label: 'Go back to stock' },
    { value: 'loss' as const, label: 'Are gone: write them off' },
  ];

  private readonly items = signal<Record<string, ItemRef | undefined>>({});
  private readonly stock = signal<Record<string, string | undefined>>({});
  private readonly lots = signal<Record<string, LotRef[]>>({});
  private readonly warehouses = signal<Warehouse[]>([]);
  protected readonly centers = signal<Record<string, string>>({});
  protected readonly actionError = signal<ProblemDetails | null>(null);

  protected readonly ops = computed(() => this.state.data()?.operations ?? []);
  protected readonly product = computed(() => this.items()[this.state.data()?.item_id ?? ''] ?? null);
  protected readonly unit = computed(() => this.product()?.base_uom_code ?? '');
  protected readonly warehouse = computed(() => this.warehouses().find((w) => w.id === this.state.data()?.warehouse_id)?.name ?? '—');
  protected readonly pct = computed(() => (this.state.data() ? madePct(this.state.data()!) : 0));
  protected readonly live = computed(() => ['planned', 'released', 'in_progress'].includes(this.state.data()?.status ?? ''));
  protected readonly inProgress = computed(() => {
    const w = this.state.data();
    return w ? dec(w.wip_issued).minus(dec(w.wip_relieved)).minus(dec(w.wip_returned || '0')).toString() : '0';
  });
  /** Materials that carry a lot or a known origin. */
  protected readonly sources = computed(() => (this.trace.data()?.materials ?? []).filter((m) => m.lot_no || (m.receipts ?? []).length || (m.made_from ?? []).length));
  private readonly actions = computed(() => (this.state.data() ? workOrderActions(this.state.data()!) : []));
  protected readonly opOptions = computed(() => this.ops().map((o) => ({ value: o.seq, label: `Step ${o.seq}${this.centers()[o.work_center_id] ? ` · ${this.centers()[o.work_center_id]}` : ''} · ${statusLabel(o.status)}` })));
  /** Units waiting for a quality check, when this person may do it. */
  protected readonly qcPending = computed(() => {
    const w = this.state.data();
    return w?.qc_required && dec(w.qty_qc_pending ?? '0').gt(0) && this.auth.can('mfg.work_order.post') ? formatQty(w.qty_qc_pending!) : '';
  });
  protected readonly qcLots = computed(() => {
    const seen = new Map<string, string>();
    for (const o of this.trace.data()?.outputs ?? []) if (o.lot_no) seen.set(o.lot_id, o.lot_no);
    return [...seen].map(([value, label]) => ({ value, label }));
  });

  protected readonly submit = submitState();
  protected readonly panel = signal<Panel>('output');
  protected readonly panelOpen = signal(false);
  protected readonly asked = signal<Ask | null>(null);
  protected readonly askOpen = signal(false);
  protected readonly date = signal(today());
  protected readonly leftover = signal<'return' | 'loss'>('return');
  protected readonly issueRows = signal<IssueRow[]>([]);
  protected readonly opSeq = signal<number | null>(null);
  protected readonly opMinutes = signal('');
  protected readonly opDone = signal(false);
  protected readonly doneQty = signal('');
  protected readonly scrapQty = signal('');
  protected readonly lotNo = signal('');
  protected readonly expiry = signal('');
  protected readonly final = signal(false);
  protected readonly qcLot = signal<string | null>(null);
  protected readonly qcAccept = signal('');
  protected readonly qcReject = signal('');
  protected readonly qcNotes = signal('');

  constructor() {
    this.lookups.warehouses().subscribe({ next: (w) => this.warehouses.set(w), error: () => undefined });
    if (this.auth.can('mfg.work_center.view')) {
      inject(ShopfloorApi).workCenters().subscribe({ next: (c) => this.centers.set(Object.fromEntries(c.map((x) => [x.id, x.name]))), error: () => undefined });
    }
    effect(() => {
      this.id();
      untracked(() => this.load());
    });
  }

  protected load(): void {
    this.state.run(this.api.workOrder(this.id()), (w) => this.loaded(w));
    this.readTrace();
  }

  protected readTrace(): void {
    this.trace.run(this.makes.workOrderTrace(this.id()));
  }

  private loaded(w: WorkOrder): void {
    this.issueRows.set(materialsToIssue(w));
    const ids = [...new Set([w.item_id, ...(w.materials ?? []).map((m) => m.item_id)])];
    forkJoin(ids.map((id) => this.lookups.item(id).pipe(catchError(() => of(null))))).subscribe((list) =>
      this.items.set(Object.fromEntries(list.filter((i): i is ItemRef => !!i).map((i) => [i.id, i]))),
    );
    this.stock.set({});
    if (!this.live() || !this.auth.can('inventory.stock.view')) return;
    for (const m of w.materials ?? []) {
      this.makes.inStock(m.item_id, w.warehouse_id).subscribe({ next: (q) => this.stock.update((s) => ({ ...s, [m.item_id]: q })), error: () => undefined });
    }
  }

  /** Puts the answer of an action on the screen and reads what it moved. */
  private changed(w: WorkOrder, text: string, detail?: string): void {
    this.panelOpen.set(false);
    this.askOpen.set(false);
    this.state.set(w);
    this.loaded(w);
    this.readTrace();
    this.toast.success(text, detail);
  }

  protected name(id: string): string {
    return this.items()[id]?.name ?? `Item ${id.slice(0, 8)}`;
  }

  protected onHand(id: string): string {
    const q = this.stock()[id];
    return q === undefined ? '' : `${formatQty(q)} ${this.items()[id]?.base_uom_code ?? ''}`;
  }

  /** Only when the part is counted in its base unit, else the two cannot be compared. */
  protected short(id: string, required: string, issued: string): boolean {
    const i = this.items()[id];
    const uom = (this.state.data()?.materials ?? []).find((m) => m.item_id === id)?.uom;
    const q = this.stock()[id];
    return q !== undefined && uom === i?.base_uom_code && dec(q).lt(dec(required).minus(dec(issued)));
  }

  protected issuedAll(required: string, issued: string): boolean {
    return dec(issued).gte(dec(required));
  }

  protected over(o: WorkOrderOperation): boolean {
    return dec(o.planned_minutes).gt(0) && dec(o.actual_minutes).gt(dec(o.planned_minutes));
  }

  protected positive(v: string): boolean {
    return dec(v || '0').gt(0);
  }

  protected negative(v: string): boolean {
    return dec(v || '0').lt(0);
  }

  protected money(v: string): string {
    return formatMoney(v);
  }

  protected move(type: string): string {
    const words: Record<string, string> = { purchase: 'Bought', receipt: 'Received', purchase_receipt: 'Bought', opening: 'Opening stock', produce: 'Made', adjustment: 'Counted in' };
    return words[type] ?? statusLabel(type);
  }

  protected lotsOf(itemId: string): { value: string; label: string }[] {
    return (this.lots()[itemId] ?? []).map((l) => ({ value: l.lot_id, label: `${l.lot_no} · ${formatQty(l.qty)}` }));
  }

  protected can(a: 'issue' | 'operation' | 'complete'): boolean {
    return this.actions().includes(a) && this.auth.can(a === 'operation' ? 'mfg.work_order.edit' : 'mfg.work_order.post');
  }

  protected may(a: Ask): boolean {
    return this.actions().includes(a) && this.auth.can(`mfg.work_order.${a}`);
  }

  protected ask(a: Ask): void {
    this.submit.reset();
    this.date.set(today());
    this.leftover.set('return');
    this.asked.set(a);
    this.askOpen.set(true);
  }

  protected confirm(): void {
    const a = this.asked()!;
    const id = this.id();
    this.submit.run(
      (key) => (a === 'close' ? this.api.close(id, { date: rfc3339(this.date()), write_off: this.leftover() === 'loss' || undefined }, key) : this.api.workOrderAction(id, a)),
      (w) => this.changed(w, `Work order ${w.doc_no}: ${statusLabel(w.status).toLowerCase()}`),
      (p) => {
        if (p.status !== 409) return false;
        this.askOpen.set(false);
        this.actionError.set(p);
        this.load();
        return true;
      },
    );
  }

  protected show(p: Panel): void {
    const w = this.state.data()!;
    this.submit.reset();
    this.actionError.set(null);
    this.date.set(today());
    this.panel.set(p);
    if (p === 'issue') {
      this.issueRows.set(materialsToIssue(w).map((r) => ({ ...r, qty: trimZeros(r.qty) })));
      for (const r of this.issueRows()) {
        if (this.items()[r.item_id]?.tracking !== 'lot') continue;
        this.lookups.itemLots(r.item_id, w.warehouse_id).subscribe({ next: (l) => this.lots.update((m) => ({ ...m, [r.item_id]: l })), error: () => undefined });
      }
    }
    if (p === 'time') {
      this.opSeq.set(this.ops().find((o) => o.status !== 'done')?.seq ?? this.ops()[0]?.seq ?? null);
      this.opMinutes.set('');
      this.opDone.set(false);
    }
    if (p === 'output') {
      const left = dec(w.qty_planned).minus(dec(w.qty_done));
      this.doneQty.set(left.gt(0) ? trimZeros(left.toString()) : '');
      this.scrapQty.set('');
      this.lotNo.set('');
      this.expiry.set('');
      this.final.set(false);
    }
    if (p === 'inspect') {
      this.qcAccept.set(trimZeros(w.qty_qc_pending ?? '0'));
      this.qcReject.set('');
      this.qcNotes.set('');
      this.qcLot.set(this.qcLots().at(-1)?.value ?? null);
    }
    this.panelOpen.set(true);
  }

  protected patchIssue(i: number, p: Partial<IssueRow>): void {
    this.issueRows.update((rows) => rows.map((r, j) => (j === i ? { ...r, ...p } : r)));
  }

  protected save(): void {
    switch (this.panel()) {
      case 'issue':
        return this.issue();
      case 'time':
        return this.recordTime();
      case 'inspect':
        return this.inspect();
      case 'output':
        return this.complete();
    }
  }

  private issue(): void {
    const body = issueBody(this.date(), this.issueRows());
    if (!this.submit.check(body.lines.length ? {} : { lines: 'Enter a quantity for at least one part.' })) return;
    this.submit.run((key) => this.api.issue(this.id(), body, key), (w) => this.changed(w, 'Parts issued'));
  }

  private recordTime(): void {
    const errors: Record<string, string> = {};
    if (this.opSeq() === null) errors['seq'] = 'Choose the step.';
    if (!dec(this.opMinutes() || '0').gt(0)) errors['minutes'] = 'Enter the minutes worked.';
    if (!this.submit.check(errors)) return;
    this.submit.run((key) => this.api.operation(this.id(), { seq: this.opSeq()!, minutes: this.opMinutes(), done: this.opDone() }, key), (w) => this.changed(w, 'Time recorded'));
  }

  private inspect(): void {
    const a = this.qcAccept() || '0';
    const r = this.qcReject() || '0';
    const errors: Record<string, string> = {};
    if (dec(a).plus(dec(r)).lte(0)) errors['qty'] = 'Enter how many passed or were rejected.';
    if (this.qcLots().length && !this.qcLot()) errors['lot'] = 'Choose the lot.';
    if (!this.submit.check(errors)) return;
    this.submit.run(
      (key) => this.api.inspect(this.id(), { date: rfc3339(today()), lot_id: this.qcLot() ?? undefined, accept_qty: a, reject_qty: r, notes: opt(this.qcNotes()) }, key),
      (w) => this.changed(w, 'Inspection recorded', `${trimZeros(a)} passed, ${trimZeros(r)} rejected.`),
    );
  }

  private complete(): void {
    if (!this.submit.check(dec(this.doneQty() || '0').gt(0) ? {} : { qty: 'Enter the good units made.' })) return;
    const body = completeBody(this.date(), this.doneQty(), this.scrapQty(), this.lotNo(), this.expiry(), this.final());
    this.submit.run(
      (key) => this.api.complete(this.id(), body, key),
      (res) => {
        this.panelOpen.set(false);
        this.toast.success(`Output ${res.doc_no} recorded`, `Cost ${formatMoney(res.output_cost)}.`);
        this.load();
      },
    );
  }
}
