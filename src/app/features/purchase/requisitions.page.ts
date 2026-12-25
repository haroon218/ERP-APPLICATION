import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { newIdempotencyKey } from '../../core/http/interceptors';
import { ToastService } from '../../core/notify/toast.service';
import { LookupApi, itemDetail, itemLabel } from '../../shared/data/lookup.api';
import { QtyPipe } from '../../shared/pipes/format.pipes';
import {
  BadgeComponent,
  ButtonComponent,
  CardComponent,
  DialogComponent,
  ErrorStateComponent,
  FactsComponent,
  FormActionsComponent,
  FormFieldComponent,
  IconComponent,
  InputComponent,
  LineColumn,
  LineGridComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SelectComponent,
  SkeletonComponent,
  StatusStepperComponent,
} from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { opt } from '../../shared/util/body';
import { addDays, dateOnly } from '../../shared/util/dates';
import { dec } from '../../shared/util/decimal';
import { ItemLine, blankItemLine, defaultsFor, linePrecision, lineUnit, reconcileLines, uomOptions } from '../../shared/util/doc-lines';
import { listState, loadState, today } from '../../shared/util/load';
import { statusLabel, statusTone } from '../../shared/util/status';
import { submitState } from '../../shared/util/submit';
import { unitCodes } from './doc-bits';
import { ProcureApi, RequestLine, Requisition, RequisitionAction, requisitionActions } from './procure.api';

/** Requested lines from the grid (items with a quantity). */
export function requestLines(rows: ItemLine[]): RequestLine[] {
  return rows
    .filter((l) => l.item)
    .map((l) => {
      const u = lineUnit(l);
      return { item_id: l.item!.id, entered_qty: l.qty, entered_uom_id: u.id, uom: u.code };
    });
}

const ACTION_LABELS: Record<RequisitionAction, string> = {
  submit: 'Submit for approval',
  approve: 'Approve',
  close: 'Close',
  cancel: 'Cancel',
};

/** Buy → Requisitions: staff ask for goods; once approved, vendors are asked for prices (RFQ). */
@Component({
  selector: 'erp-requisition-list-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, ButtonComponent, CardComponent, IconComponent, InputComponent, PageHeaderComponent, SelectComponent, DataGridComponent],
  template: `
    <erp-page-header title="Requisitions" subtitle="Goods staff have asked to buy">
      <a erp-button routerLink="/purchase/rfqs">Price requests</a>
      @if (canCreate) {<a erp-button variant="primary" routerLink="/purchase/requisitions/new"><erp-icon name="plus" [size]="16" />New requisition</a>}
    </erp-page-header>
    <erp-card [flush]="true">
      <div class="toolbar">
        <erp-select class="filter" [options]="statuses" [value]="status()" (valueChange)="status.set($event ?? '')" ariaLabel="Status" />
        <erp-input class="filter" type="date" [(value)]="from" ariaLabel="From date" />
        <erp-input class="filter" type="date" [(value)]="to" ariaLabel="To date" />
      </div>
      <erp-data-grid [columns]="columns" [rows]="list.rows()" [loading]="list.loading()" [error]="list.error()" [hasMore]="list.hasMore()"
        emptyTitle="No requisitions in these dates" emptyMessage="Anyone who needs goods bought writes a requisition; a manager approves it."
        (loadMore)="list.more()" (retry)="list.reload()" (rowClick)="open($event)" />
    </erp-card>
  `,
  styles: `
    .scroll {
      overflow-x: auto;
    }
  `,
})
export class RequisitionListPage {
  private readonly api = inject(ProcureApi);
  private readonly router = inject(Router);
  private readonly ctx = inject(ContextStore);
  protected readonly canCreate = inject(AuthStore).can('purchase.requisition.create');
  protected readonly statuses = [{ value: '', label: 'Any status' }, ...['draft', 'submitted', 'approved', 'closed', 'cancelled'].map((s) => ({ value: s, label: statusLabel(s) }))];
  protected readonly status = signal('');
  protected readonly from = signal(addDays(today(), -30));
  protected readonly to = signal(today());
  protected readonly list = listState<Requisition>((cursor) => this.api.requisitions({ status: this.status() || null, from: this.from(), to: this.to(), cursor }));
  protected readonly columns: GridColumn<Requisition>[] = [
    { field: 'doc_no', header: 'Requisition', width: '130px' },
    { field: 'doc_date', header: 'Date', type: 'date', width: '110px' },
    { field: 'needed_by', header: 'Needed by', type: 'date', width: '110px' },
    { field: 'notes', header: 'Notes' },
    { field: 'status', header: 'Status', type: 'badge', width: '120px', format: (r) => statusLabel(r.status), tone: (r) => statusTone(r.status) },
  ];

  constructor() {
    effect(() => {
      this.status();
      this.from();
      this.to();
      this.ctx.companyId();
      this.list.reload();
    });
  }

  protected open(r: Requisition): void {
    void this.router.navigate(['/purchase/requisitions', r.id]);
  }
}

/** New requisition: items and quantities, no prices. */
@Component({
  selector: 'erp-requisition-form-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, ButtonComponent, CardComponent, FormActionsComponent, FormFieldComponent, InputComponent, LineGridComponent, PageHeaderComponent, ProblemNoteComponent],
  template: `
    <erp-page-header [title]="rfq() ? 'New price request' : 'New requisition'" [subtitle]="rfq() ? 'The items vendors are asked to quote for' : 'What is needed and by when. Prices come later from vendors.'" [back]="home()" [backLabel]="rfq() ? 'Price requests' : 'Requisitions'" />
    <div class="doc-stack">
      <erp-problem-note [problem]="submit.problem()" />
      <erp-card>
        <div class="doc-head">
          <erp-form-field label="Date" [required]="true"><erp-input type="date" [(value)]="date" ariaLabel="Date" /></erp-form-field>
          @if (!rfq()) {<erp-form-field label="Needed by" [error]="errors()['needed_by']"><erp-input type="date" [(value)]="neededBy" ariaLabel="Needed by" /></erp-form-field>}
          <erp-form-field label="Why / notes"><erp-input [(value)]="notes" ariaLabel="Notes" /></erp-form-field>
        </div>
      </erp-card>
      <erp-card title="Items" [flush]="true">
        <erp-line-grid [columns]="columns" [rows]="rows()" (rowsChange)="rows.set(reconcile($event))" [newRow]="newRow" (lookupPicked)="onItemPicked($event)" />
        @if (errors()['lines']; as msg) {<p class="err" role="alert">{{ msg }}</p>}
      </erp-card>
      <erp-form-actions>
        <a erp-button [routerLink]="home()">Cancel</a>
        <button erp-button variant="primary" type="button" data-save-request [loading]="submit.saving()" (click)="save()">Save {{ rfq() ? 'price request' : 'requisition' }}</button>
      </erp-form-actions>
    </div>
  `,
  styles: `.err { margin: 0; padding: var(--sp-2) var(--sp-3); color: var(--danger); font-size: 13px; }`,
})
export class RequisitionFormPage {
  private readonly api = inject(ProcureApi);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  /** Set by the route: the same form asks vendors for prices without a requisition. */
  readonly rfq = input(false);
  protected readonly home = computed(() => (this.rfq() ? '/purchase/rfqs' : '/purchase/requisitions'));
  protected readonly lookups = inject(LookupApi);
  protected readonly submit = submitState();
  protected readonly errors = this.submit.errors;
  protected readonly newRow = blankItemLine;
  protected readonly date = signal(today());
  protected readonly neededBy = signal('');
  protected readonly notes = signal('');
  protected readonly rows = signal<ItemLine[]>([blankItemLine()]);
  protected readonly columns: LineColumn<ItemLine>[] = [
    { key: 'item', header: 'Item', type: 'lookup', search: this.lookups.searchItems, display: itemLabel, detail: itemDetail, placeholder: 'Type name, code or scan' },
    { key: 'uom_id', header: 'Unit', type: 'select', width: '120px', options: (r) => uomOptions(r.item) },
    { key: 'qty', header: 'Qty', type: 'decimal', width: '140px', precision: linePrecision, error: (_, i) => this.errors()[`lines[${i}].qty`] },
  ];

  protected reconcile(next: ItemLine[]): ItemLine[] {
    return reconcileLines(this.rows(), next, false);
  }

  protected onItemPicked(e: { index: number }): void {
    const row = this.rows()[e.index];
    if (!row?.item) return;
    const d = defaultsFor(row.item, 'purchase');
    this.rows.set(this.rows().map((l, i) => (i === e.index ? { ...l, uom_id: d.uom_id } : l)));
  }

  protected save(): void {
    const errors: Record<string, string> = {};
    if (!this.rows().some((l) => l.item)) errors['lines'] = 'Add at least one item.';
    this.rows().forEach((l, i) => {
      if (l.item && (l.qty === '' || dec(l.qty).lte(0))) errors[`lines[${i}].qty`] = 'Enter a quantity.';
    });
    if (this.neededBy() && this.neededBy() < this.date()) errors['needed_by'] = 'This is before the date.';
    if (!this.submit.check(errors)) return;
    if (this.rfq()) {
      this.submit.run(
        (key) => this.api.createRfq({ doc_date: this.date(), notes: opt(this.notes()), lines: requestLines(this.rows()) }, key),
        (r) => {
          this.toast.success(`Price request ${r.doc_no} saved`, 'Now enter what each vendor asks.');
          void this.router.navigate(['/purchase/rfqs', r.id]);
        },
      );
      return;
    }
    this.submit.run(
      (key) => this.api.createRequisition({ doc_date: this.date(), needed_by: opt(this.neededBy()), notes: opt(this.notes()), lines: requestLines(this.rows()) }, key),
      (r) => {
        this.toast.success(`Requisition ${r.doc_no} saved`, 'Submit it for approval when it is ready.');
        void this.router.navigate(['/purchase/requisitions', r.id]);
      },
    );
  }
}

/** One requisition: approve it, then ask vendors for prices. */
@Component({
  selector: 'erp-requisition-detail-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [QtyPipe, BadgeComponent, ButtonComponent, CardComponent, DialogComponent, ErrorStateComponent, FactsComponent, FormFieldComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent, SkeletonComponent, StatusStepperComponent],
  template: `
    @if (state.error(); as err) {
      <erp-page-header title="Requisition" back="/purchase/requisitions" backLabel="Requisitions" />
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (!state.data()) {
      <erp-page-header title="Requisition" back="/purchase/requisitions" backLabel="Requisitions" />
      <erp-card><erp-skeleton [lines]="5" height="24px" /></erp-card>
    } @else {
      @let r = state.data()!;
      <erp-page-header [title]="r.doc_no" [subtitle]="r.notes" back="/purchase/requisitions" backLabel="Requisitions">
        <erp-badge header-badge [tone]="tone(r.status)">{{ name(r.status) }}</erp-badge>
        @for (a of actions(); track a) {
          <button erp-button [attr.data-action]="a" [variant]="a === 'cancel' ? 'danger' : a === 'approve' || (a === 'submit' && !actions().includes('approve')) ? 'primary' : 'secondary'" type="button" [loading]="busy() === a" (click)="ask(a)">{{ label(a) }}</button>
        }
        @if (r.status === 'approved' && canRfq) {
          <button erp-button variant="primary" type="button" data-make-rfq [loading]="busy() === 'rfq'" (click)="makeRfq()">Ask vendors for prices</button>
        }
      </erp-page-header>
      <div class="doc-stack">
        <erp-problem-note [problem]="actionError()" />
        <erp-card>
          <erp-status-stepper [steps]="steps" [current]="r.status" />
          <erp-facts [facts]="facts()" />
        </erp-card>
        <erp-card title="Items" [flush]="true">
          <div class="scroll"><table class="erp-table">
            <thead><tr><th>Item</th><th class="num">Qty</th></tr></thead>
            <tbody>
              @for (l of r.lines ?? []; track l.id) {
                <tr><td>{{ l.item_name }}</td><td class="num">{{ l.entered_qty | qty }} {{ codes()[l.entered_uom_id] }}</td></tr>
              }
            </tbody>
          </table></div>
        </erp-card>
      </div>
    }
    <erp-dialog [title]="confirm() ? label(confirm()!) : ''" [(visible)]="confirmOpen">
      @if (confirm() === 'cancel') {
        <erp-form-field label="Why is it cancelled?" [required]="true"><erp-input [(value)]="reason" ariaLabel="Reason" /></erp-form-field>
      } @else {
        <p>{{ confirm() === 'approve' ? 'Once approved, vendors can be asked for prices.' : confirm() === 'close' ? 'Nothing more will be bought against it.' : 'It goes to a manager for approval.' }}</p>
      }
      <div dialog-footer>
        <button erp-button type="button" (click)="confirmOpen.set(false)">Go back</button>
        <button erp-button [variant]="confirm() === 'cancel' ? 'danger' : 'primary'" type="button" [disabled]="confirm() === 'cancel' && !reason().trim()" data-confirm (click)="run()">{{ confirm() ? label(confirm()!) : '' }}</button>
      </div>
    </erp-dialog>
  `,
})
export class RequisitionDetailPage {
  private readonly api = inject(ProcureApi);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);
  readonly id = input.required<string>();

  protected readonly canRfq = this.auth.can('purchase.rfq.create');
  protected readonly state = loadState<Requisition>();
  protected readonly steps = ['draft', 'submitted', 'approved', 'closed'];
  protected readonly tone = statusTone;
  protected readonly name = statusLabel;
  protected readonly codes = unitCodes();
  protected readonly busy = signal<string | null>(null);
  protected readonly actionError = signal<ProblemDetails | null>(null);
  protected readonly confirm = signal<RequisitionAction | null>(null);
  protected readonly confirmOpen = signal(false);
  protected readonly reason = signal('');
  protected readonly actions = computed(() =>
    requisitionActions(this.state.data()?.status ?? '').filter((a) => (a === 'approve' ? this.auth.can('purchase.requisition.approve') : a === 'cancel' ? this.auth.can('purchase.requisition.cancel') : this.auth.can('purchase.requisition.edit'))),
  );
  protected readonly facts = computed<[string, string][]>(() => {
    const r = this.state.data();
    return r ? [['Date', dateOnly(r.doc_date)], ['Needed by', dateOnly(r.needed_by)]] : [];
  });

  constructor() {
    effect(() => {
      this.id();
      this.load();
    });
  }

  protected load(): void {
    this.state.run(this.api.requisition(this.id()));
  }

  protected label(a: RequisitionAction): string {
    return ACTION_LABELS[a];
  }

  protected ask(a: RequisitionAction): void {
    this.confirm.set(a);
    this.reason.set('');
    this.confirmOpen.set(true);
  }

  protected run(): void {
    const r = this.state.data();
    const a = this.confirm();
    if (!r || !a) return;
    this.confirmOpen.set(false);
    this.busy.set(a);
    this.actionError.set(null);
    this.api.requisitionAction(r.id, a, r.version, this.reason().trim()).subscribe({
      next: (res) => {
        this.busy.set(null);
        this.toast.success(`Requisition ${r.doc_no}: ${statusLabel(res.status).toLowerCase()}`);
        this.load();
      },
      error: (e: unknown) => {
        this.busy.set(null);
        this.actionError.set(toProblem(e));
      },
    });
  }

  protected makeRfq(): void {
    const r = this.state.data();
    if (!r) return;
    this.busy.set('rfq');
    this.api.createRfq({ requisition_id: r.id, doc_date: today() }, newIdempotencyKey()).subscribe({
      next: (q) => {
        this.busy.set(null);
        this.toast.success(`Price request ${q.doc_no} made`, 'Enter each vendor’s prices on it.');
        void this.router.navigate(['/purchase/rfqs', q.id]);
      },
      error: (e: unknown) => {
        this.busy.set(null);
        this.actionError.set(toProblem(e));
      },
    });
  }
}
