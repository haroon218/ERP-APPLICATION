import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { catchError, forkJoin, map, of } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { LookupApi } from '../../shared/data/lookup.api';
import { MoneyPipe, QtyPipe } from '../../shared/pipes/format.pipes';
import {
  BadgeComponent,
  ButtonComponent,
  CardComponent,
  DecimalInputComponent,
  DialogComponent,
  ErrorStateComponent,
  FactsComponent,
  FormFieldComponent,
  InputComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SelectComponent,
  SkeletonComponent,
  StatusStepperComponent,
} from '../../shared/ui';
import { opt } from '../../shared/util/body';
import { dateOnly, rfc3339 } from '../../shared/util/dates';
import { dec, formatMoney, formatQty, toQtyString } from '../../shared/util/decimal';
import { loadState, today } from '../../shared/util/load';
import { statusLabel, statusTone } from '../../shared/util/status';
import { trimZeros } from '../../shared/util/doc-lines';
import { submitState } from '../../shared/util/submit';
import { CompleteRequest, IssueRequest, MfgApi, WORK_ORDER_STEPS, WorkOrder, materialsToIssue, workOrderActions } from './mfg.api';

interface IssueRow {
  item_id: string;
  uom: string;
  qty: string;
}

/** POST /issues body: rows with a quantity above zero, date RFC 3339. */
export function issueBody(date: string, rows: IssueRow[]): IssueRequest {
  return {
    date: rfc3339(date),
    lines: rows.filter((r) => r.qty !== '' && dec(r.qty).gt(0)).map((r) => ({ item_id: r.item_id, qty: toQtyString(r.qty) })),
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

type HeaderAction = 'release' | 'cancel' | 'close';

const CONFIRM: Record<HeaderAction, { label: string; text: string }> = {
  release: { label: 'Release to the floor', text: 'Parts can be issued and output recorded once the work order is released.' },
  cancel: { label: 'Cancel work order', text: 'The work order is cancelled. Only orders with no parts issued and nothing made can be cancelled.' },
  close: { label: 'Close work order', text: 'Work in progress is cleared and any cost left over is booked as a variance. This cannot be undone.' },
};

/** One work order: parts, steps, output and costs, with the next action for its status. */
@Component({
  selector: 'erp-work-order-detail-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    MoneyPipe,
    QtyPipe,
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    DecimalInputComponent,
    DialogComponent,
    ErrorStateComponent,
    FactsComponent,
    FormFieldComponent,
    InputComponent,
    PageHeaderComponent,
    ProblemNoteComponent,
    SelectComponent,
    SkeletonComponent,
    StatusStepperComponent,
  ],
  template: `
    @if (state.error(); as err) {
      <erp-page-header title="Work order" />
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (!state.data()) {
      <erp-page-header title="Work order" />
      <erp-card><erp-skeleton [lines]="6" height="24px" /></erp-card>
    } @else {
      @let w = state.data()!;
      <erp-page-header [title]="'Work order ' + w.doc_no" [subtitle]="name(w.item_id)">
        <a erp-button routerLink="/make/work-orders">All work orders</a>
        @for (a of headerActions(); track a) {
          <button erp-button [variant]="a === 'cancel' ? 'danger' : a === 'release' ? 'primary' : 'secondary'" type="button" [loading]="busy() === a" (click)="ask(a)">{{ confirmLabel(a) }}</button>
        }
      </erp-page-header>

      <div class="doc-stack">
        <erp-problem-note [problem]="actionError()" />
        <erp-card>
          <erp-status-stepper [steps]="steps" [current]="w.status" />
          <erp-facts [facts]="facts()" />
        </erp-card>

        <erp-card title="Parts" [flush]="true">
          @if (!(w.materials ?? []).length) {
            <p class="pad muted">This work order has no parts.</p>
          } @else {
            <table class="erp-table">
              <thead>
                <tr><th>Part</th><th class="num">Needed</th><th class="num">Issued</th><th class="num">Cost issued</th><th></th></tr>
              </thead>
              <tbody>
                @for (m of w.materials ?? []; track m.item_id) {
                  <tr>
                    <td>{{ name(m.item_id) }}</td>
                    <td class="num">{{ m.qty_required | qty: 3 : m.uom }}</td>
                    <td class="num">{{ m.qty_issued | qty: 3 : m.uom }}</td>
                    <td class="num">{{ m.cost_issued | money }}</td>
                    <td>
                      @if (issuedAll(m.qty_required, m.qty_issued)) {
                        <erp-badge tone="success">Issued</erp-badge>
                      }
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          }
        </erp-card>

        @if ((w.operations ?? []).length) {
          <erp-card title="Steps" [flush]="true">
            <table class="erp-table">
              <thead>
                <tr><th>Step</th><th class="num">Planned minutes</th><th class="num">Actual minutes</th><th></th></tr>
              </thead>
              <tbody>
                @for (o of w.operations ?? []; track o.seq) {
                  <tr>
                    <td>{{ o.seq }}</td>
                    <td class="num">{{ o.planned_minutes | qty: 0 }}</td>
                    <td class="num">{{ o.actual_minutes | qty: 0 }}</td>
                    <td><erp-badge [tone]="tone(o.status)">{{ label(o.status) }}</erp-badge></td>
                  </tr>
                }
              </tbody>
            </table>
          </erp-card>
        }

        @if (can('issue') && issueRows().length) {
          <erp-card title="Issue parts" [flush]="true">
            <erp-problem-note [problem]="issueSubmit.problem()" />
            <div class="pad row">
              <erp-form-field label="Date">
                <erp-input type="date" [(value)]="issueDate" ariaLabel="Issue date" />
              </erp-form-field>
            </div>
            <table class="erp-table">
              <thead>
                <tr><th>Part</th><th class="num">Quantity to issue</th></tr>
              </thead>
              <tbody>
                @for (r of issueRows(); track r.item_id; let i = $index) {
                  <tr>
                    <td>{{ name(r.item_id) }} <span class="muted">{{ r.uom }}</span></td>
                    <td class="num"><erp-decimal-input [compact]="true" [precision]="6" [value]="r.qty" (valueChange)="setIssueQty(i, $event)" [ariaLabel]="'Issue ' + name(r.item_id)" /></td>
                  </tr>
                }
              </tbody>
            </table>
            <div class="pad">
              <button erp-button variant="primary" type="button" [loading]="issueSubmit.saving()" (click)="issue()">Issue parts</button>
            </div>
          </erp-card>
        }

        @if (can('operation') && (w.operations ?? []).length) {
          <erp-card title="Record time">
            <erp-problem-note [problem]="opSubmit.problem()" />
            <div class="doc-head">
              <erp-form-field label="Step" [required]="true">
                <erp-select [options]="opOptions()" [(value)]="opSeq" ariaLabel="Step" />
              </erp-form-field>
              <erp-form-field label="Minutes worked" [required]="true" [error]="opSubmit.errors()['minutes']">
                <erp-decimal-input [(value)]="opMinutes" [precision]="2" ariaLabel="Minutes worked" />
              </erp-form-field>
              <erp-form-field label="Step finished">
                <label class="chk"><input type="checkbox" [checked]="opDone()" (change)="opDone.set($any($event.target).checked)" /> Mark as done</label>
              </erp-form-field>
            </div>
            <button erp-button type="button" [loading]="opSubmit.saving()" (click)="recordTime()">Record time</button>
          </erp-card>
        }

        @if (qcPending(); as pending) {
          <erp-card title="Quality check" data-qc>
            <erp-problem-note [problem]="qcSubmit.problem()" />
            <p class="muted">{{ pending }} made and waiting for inspection: they cannot be sold or used until they pass.</p>
            <div class="doc-head">
              <erp-form-field label="Passed" [error]="qcSubmit.errors()['qty']">
                <erp-decimal-input [(value)]="qcAccept" [precision]="6" ariaLabel="Passed" />
              </erp-form-field>
              <erp-form-field label="Rejected" hint="Rejected units go to damaged stock.">
                <erp-decimal-input [(value)]="qcReject" [precision]="6" ariaLabel="Rejected" />
              </erp-form-field>
              <erp-form-field label="Notes">
                <erp-input [(value)]="qcNotes" ariaLabel="Inspection notes" />
              </erp-form-field>
            </div>
            <button erp-button variant="primary" type="button" data-inspect [loading]="qcSubmit.saving()" (click)="inspect()">Record inspection</button>
          </erp-card>
        }

        @if (can('complete')) {
          <erp-card title="Record output">
            <erp-problem-note [problem]="doneSubmit.problem()" />
            <div class="doc-head">
              <erp-form-field label="Good units made" [required]="true" [error]="doneSubmit.errors()['qty']">
                <erp-decimal-input [(value)]="doneQty" [precision]="6" ariaLabel="Good units made" />
              </erp-form-field>
              <erp-form-field label="Scrapped" hint="Made and thrown away: their cost stays on the good units.">
                <erp-decimal-input [(value)]="scrapQty" [precision]="6" ariaLabel="Scrapped" />
              </erp-form-field>
              <erp-form-field label="Date">
                <erp-input type="date" [(value)]="doneDate" ariaLabel="Output date" />
              </erp-form-field>
              <erp-form-field label="Lot number">
                <erp-input [(value)]="lotNo" ariaLabel="Lot number" />
              </erp-form-field>
              <erp-form-field label="Expiry date">
                <erp-input type="date" [(value)]="expiry" ariaLabel="Expiry date" />
              </erp-form-field>
              <erp-form-field label="Last output">
                <label class="chk"><input type="checkbox" [checked]="final()" (change)="final.set($any($event.target).checked)" /> Nothing more will be made</label>
              </erp-form-field>
            </div>
            <button erp-button variant="primary" type="button" [loading]="doneSubmit.saving()" (click)="complete()">Record output</button>
          </erp-card>
        }
      </div>
    }

    <erp-dialog [title]="confirm() ? confirmLabel(confirm()!) : ''" [(visible)]="confirmOpen">
      <p>{{ confirm() ? confirmText(confirm()!) : '' }}</p>
      <div dialog-footer>
        <button erp-button type="button" (click)="confirmOpen.set(false)">Go back</button>
        <button erp-button [variant]="confirm() === 'cancel' ? 'danger' : 'primary'" type="button" (click)="run()">{{ confirm() ? confirmLabel(confirm()!) : '' }}</button>
      </div>
    </erp-dialog>
  `,
  styles: `
    .pad {
      padding: var(--sp-3) var(--sp-4);
      margin: 0;
    }
    .row {
      max-width: 240px;
    }
    .chk {
      display: inline-flex;
      gap: var(--sp-2);
      align-items: center;
      font-size: 13px;
      min-height: 36px;
    }
  `,
})
export class WorkOrderDetailPage {
  private readonly api = inject(MfgApi);
  private readonly lookups = inject(LookupApi);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);

  readonly id = input.required<string>();

  protected readonly state = loadState<WorkOrder>();
  protected readonly steps: string[] = WORK_ORDER_STEPS;
  protected readonly names = signal<Record<string, string>>({});
  protected readonly busy = signal<HeaderAction | null>(null);
  protected readonly actionError = signal<ProblemDetails | null>(null);
  protected readonly confirm = signal<HeaderAction | null>(null);
  protected readonly confirmOpen = signal(false);
  protected readonly tone = statusTone;
  protected readonly label = statusLabel;

  protected readonly issueSubmit = submitState();
  protected readonly issueDate = signal(today());
  protected readonly issueRows = signal<IssueRow[]>([]);

  protected readonly opSubmit = submitState();
  protected readonly opSeq = signal<number | null>(null);
  protected readonly opMinutes = signal('');
  protected readonly opDone = signal(false);

  protected readonly doneSubmit = submitState();
  protected readonly doneQty = signal('');
  protected readonly scrapQty = signal('');
  protected readonly doneDate = signal(today());
  protected readonly lotNo = signal('');
  protected readonly expiry = signal('');
  protected readonly final = signal(false);

  protected readonly qcSubmit = submitState();
  protected readonly qcAccept = signal('');
  protected readonly qcReject = signal('');
  protected readonly qcNotes = signal('');
  /** Units waiting for QC, formatted, when this user may inspect them; empty otherwise. */
  protected readonly qcPending = computed(() => {
    const w = this.state.data();
    if (!w?.qc_required || !dec(w.qty_qc_pending ?? '0').gt(0) || !this.auth.can('mfg.work_order.post')) return '';
    return formatQty(w.qty_qc_pending!);
  });

  private readonly actions = computed(() => {
    const w = this.state.data();
    return w ? workOrderActions(w) : [];
  });
  protected readonly headerActions = computed(() => {
    const perms: Record<HeaderAction, string> = { release: 'mfg.work_order.release', cancel: 'mfg.work_order.cancel', close: 'mfg.work_order.close' };
    return (['release', 'close', 'cancel'] as HeaderAction[]).filter((a) => this.actions().includes(a) && this.auth.can(perms[a]));
  });
  protected readonly opOptions = computed(() =>
    (this.state.data()?.operations ?? []).map((o) => ({ value: o.seq, label: `Step ${o.seq} · ${statusLabel(o.status)}` })),
  );
  protected readonly facts = computed<[string, string][]>(() => {
    const w = this.state.data();
    if (!w) return [];
    return [
      ['Status', statusLabel(w.status)],
      ['Date', dateOnly(w.date)],
      ['Planned', formatQty(w.qty_planned)],
      ['Made', formatQty(w.qty_done)],
      ['Scrapped', formatQty(w.qty_scrap)],
      ['Parts', w.backflush ? 'Taken automatically with output' : 'Issued by hand'],
      ['Standard cost', formatMoney(w.standard_cost)],
      ['Actual cost', formatMoney(w.actual_cost)],
      ['Variance', formatMoney(w.variance)],
      ['Work in progress', formatMoney(dec(w.wip_issued).minus(dec(w.wip_relieved)))],
    ];
  });

  constructor() {
    effect(() => {
      this.id();
      this.load();
    });
  }

  protected load(): void {
    this.state.run(this.api.workOrder(this.id()), (w) => this.loaded(w));
  }

  private loaded(w: WorkOrder): void {
    this.issueRows.set(materialsToIssue(w));
    this.opSeq.set((w.operations ?? []).find((o) => o.status !== 'done')?.seq ?? w.operations?.[0]?.seq ?? null);
    this.qcAccept.set(dec(w.qty_qc_pending ?? '0').gt(0) ? trimZeros(w.qty_qc_pending!) : '');
    const left = dec(w.qty_planned).minus(dec(w.qty_done));
    this.doneQty.set(left.gt(0) ? left.toString() : '');
    const ids = [w.item_id, ...(w.materials ?? []).map((m) => m.item_id)].filter((id) => !this.names()[id]);
    if (!ids.length) return;
    forkJoin(ids.map((id) => this.lookups.item(id).pipe(map((i) => [id, i.name] as const), catchError(() => of([id, ''] as const))))).subscribe(
      (pairs) => this.names.update((n) => ({ ...n, ...Object.fromEntries(pairs.filter(([, v]) => v)) })),
    );
  }

  protected name(id: string): string {
    return this.names()[id] || `Item ${id.slice(0, 8)}`;
  }

  protected issuedAll(required: string, issued: string): boolean {
    return dec(issued).gte(dec(required));
  }

  protected can(a: 'issue' | 'operation' | 'complete'): boolean {
    const perm = a === 'operation' ? 'mfg.work_order.edit' : 'mfg.work_order.post';
    return this.actions().includes(a) && this.auth.can(perm);
  }

  protected confirmLabel(a: HeaderAction): string {
    return CONFIRM[a].label;
  }

  protected confirmText(a: HeaderAction): string {
    return CONFIRM[a].text;
  }

  protected ask(a: HeaderAction): void {
    this.confirm.set(a);
    this.confirmOpen.set(true);
  }

  protected run(): void {
    const w = this.state.data();
    const a = this.confirm();
    if (!w || !a) return;
    this.confirmOpen.set(false);
    this.busy.set(a);
    this.actionError.set(null);
    this.api.workOrderAction(w.id, a).subscribe({
      next: (next) => {
        this.busy.set(null);
        this.state.set(next);
        this.loaded(next);
        this.toast.success(`Work order ${next.doc_no}: ${statusLabel(next.status).toLowerCase()}`);
      },
      error: (e: unknown) => {
        this.busy.set(null);
        const p = toProblem(e);
        this.actionError.set(p);
        if (p.status === 409) this.load();
      },
    });
  }

  protected setIssueQty(i: number, qty: string): void {
    this.issueRows.update((rows) => rows.map((r, j) => (j === i ? { ...r, qty } : r)));
  }

  protected issue(): void {
    const body = issueBody(this.issueDate(), this.issueRows());
    if (!this.issueSubmit.check(body.lines.length ? {} : { lines: 'Enter a quantity to issue.' })) {
      this.toast.warning('Nothing to issue', 'Enter a quantity for at least one part.');
      return;
    }
    this.issueSubmit.run(
      (key) => this.api.issue(this.id(), body, key),
      (next) => {
        this.state.set(next);
        this.loaded(next);
        this.toast.success('Parts issued');
      },
    );
  }

  protected recordTime(): void {
    const seq = this.opSeq();
    const errors: Record<string, string> = {};
    if (seq === null) errors['seq'] = 'Choose the step.';
    if (this.opMinutes() === '' || dec(this.opMinutes()).lte(0)) errors['minutes'] = 'Enter the minutes worked.';
    if (!this.opSubmit.check(errors)) return;
    this.opSubmit.run(
      (key) => this.api.operation(this.id(), { seq: seq!, minutes: this.opMinutes(), done: this.opDone() }, key),
      (next) => {
        this.state.set(next);
        this.loaded(next);
        this.opMinutes.set('');
        this.opDone.set(false);
        this.toast.success('Time recorded');
      },
    );
  }

  protected inspect(): void {
    const a = this.qcAccept() || '0', r = this.qcReject() || '0';
    if (!this.qcSubmit.check(dec(a).plus(dec(r)).lte(0) ? { qty: 'Enter how many passed or were rejected.' } : {})) return;
    this.qcSubmit.run(
      (key) => this.api.inspect(this.id(), { date: rfc3339(today()), accept_qty: a, reject_qty: r, notes: this.qcNotes().trim() || undefined }, key),
      (next) => {
        this.state.set(next);
        this.loaded(next);
        this.qcReject.set('');
        this.qcNotes.set('');
        this.toast.success('Inspection recorded', `${trimZeros(a)} passed, ${trimZeros(r)} rejected.`);
      },
    );
  }

  protected complete(): void {
    if (!this.doneSubmit.check(this.doneQty() === '' || dec(this.doneQty()).lte(0) ? { qty: 'Enter the good units made.' } : {})) return;
    const body = completeBody(this.doneDate(), this.doneQty(), this.scrapQty(), this.lotNo(), this.expiry(), this.final());
    this.doneSubmit.run(
      (key) => this.api.complete(this.id(), body, key),
      (res) => {
        this.toast.success(`Output ${res.doc_no} recorded`, `Cost ${formatMoney(res.output_cost)}.`);
        this.scrapQty.set('');
        this.lotNo.set('');
        this.expiry.set('');
        this.final.set(false);
        this.load();
      },
    );
  }
}
