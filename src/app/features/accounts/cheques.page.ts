import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { forkJoin, map } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ToastService } from '../../core/notify/toast.service';
import { LookupApi, PartyRef, partyDetail, partyLabel } from '../../shared/data/lookup.api';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import { AutocompleteComponent, ButtonComponent, CardComponent, DecimalInputComponent, DialogComponent, FormFieldComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent, SelectComponent } from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { clean } from '../../shared/util/body';
import { listState, loadState, today } from '../../shared/util/load';
import { submitState } from '../../shared/util/submit';
import { BankAccount, CHEQUE_STATUS, Cheque, LedgerApi, chequeProblem, chequeTotals } from './ledger.api';
import { LINKS } from '../reports/link-style';

export function chequeStatusText(c: Pick<Cheque, 'status' | 'post_dated'>): string {
  const s = CHEQUE_STATUS[c.status]?.label ?? c.status;
  return c.post_dated && c.status === 'received' ? `${s} (post-dated)` : s;
}

/**
 * Accounts → Cheques: cheques received from customers (in hand → deposited → cleared or bounced) and cheques
 * issued to vendors (issued → cleared, bounced or stopped). A post-dated cheque waits in hand until its date.
 */
@Component({
  selector: 'erp-cheques-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MoneyPipe, AutocompleteComponent, ButtonComponent, CardComponent, DecimalInputComponent, DialogComponent, FormFieldComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent, SelectComponent, DataGridComponent],
  template: `
    <erp-page-header title="Cheques" subtitle="Received from customers and issued to vendors, including post-dated ones">
      @if (canIssue) {
        <button erp-button type="button" (click)="record('out')">Issue a cheque</button>
      }
      @if (canCreate) {
        <button erp-button variant="primary" type="button" (click)="record('in')">Receive a cheque</button>
      }
    </erp-page-header>
    @if (open.data(); as o) {
      <div class="kpis">
        <div><b>{{ o.inHand | money }}</b><span>In hand</span></div>
        <div [class.warn]="o.ready"><b>{{ o.ready }}</b><span>Can go to the bank today</span></div>
        <div><b>{{ o.atBank | money }}</b><span>At the bank, not cleared</span></div>
        <div><b>{{ o.ours | money }}</b><span>Ours, not presented yet</span></div>
      </div>
    }
    <erp-card [flush]="true">
      <div class="toolbar">
        <div class="seg" role="group" aria-label="Direction">
          @for (d of directions; track d.value) {
            <button type="button" [attr.aria-pressed]="direction() === d.value" (click)="direction.set(d.value)">{{ d.label }}</button>
          }
        </div>
        <erp-select class="filter" [options]="statuses" [value]="status()" (valueChange)="status.set($event)" [clearable]="true" placeholder="Any status" ariaLabel="Status" />
        <span class="muted end">Dated up to</span>
        <erp-input class="day" type="date" [(value)]="dueBy" ariaLabel="Dated up to" />
      </div>
      <erp-data-grid
        [columns]="columns"
        [rows]="list.rows()"
        [loading]="list.loading()"
        [error]="list.error()"
        [hasMore]="list.hasMore()"
        emptyTitle="No cheques"
        emptyMessage="Record a cheque when a customer hands one over or when you write one to a vendor."
        (loadMore)="list.more()"
        (retry)="list.reload()"
        (rowClick)="pick($event)"
      />
    </erp-card>

    <erp-dialog [title]="dir() === 'in' ? 'Receive a cheque' : 'Issue a cheque'" [(visible)]="formOpen" [side]="true" width="440px">
      <div class="form">
        <erp-problem-note [problem]="submit.problem()" />
        <erp-form-field [label]="dir() === 'in' ? 'From customer' : 'To vendor'" [required]="true">
          <erp-autocomplete [search]="dir() === 'in' ? lookups.searchCustomers : lookups.searchVendors" [display]="partyLabel" [detail]="partyDetail" [(selected)]="party" ariaLabel="Party" />
        </erp-form-field>
        <div class="pair">
          <erp-form-field label="Amount" [required]="true"><erp-decimal-input [(value)]="amount" [precision]="2" ariaLabel="Amount" /></erp-form-field>
          <erp-form-field label="Cheque number" [required]="true"><erp-input [(value)]="chequeNo" ariaLabel="Cheque number" /></erp-form-field>
          <erp-form-field label="Date on the cheque" [required]="true" hint="A later date makes it post-dated."><erp-input type="date" [(value)]="chequeDate" ariaLabel="Cheque date" /></erp-form-field>
          <erp-form-field [label]="dir() === 'in' ? 'Received on' : 'Written on'"><erp-input type="date" [(value)]="docDate" ariaLabel="Document date" /></erp-form-field>
        </div>
        @if (dir() === 'in') {
          <erp-form-field label="Bank it is drawn on"><erp-input [(value)]="drawnOn" placeholder="e.g. HBL" ariaLabel="Drawn on" /></erp-form-field>
        } @else {
          <erp-form-field label="Our bank account" [required]="true"><erp-select [options]="bankOptions()" [value]="bank()" (valueChange)="bank.set($event)" ariaLabel="Bank account" /></erp-form-field>
        }
        <erp-form-field label="Note"><erp-input [(value)]="notes" ariaLabel="Cheque note" /></erp-form-field>
        <p class="muted small">{{ dir() === 'in' ? 'The customer still owes the amount until the cheque is deposited. The oldest invoices are settled first.' : 'The oldest bills are settled first. The money leaves our account in the books now.' }}</p>
        @if (problem(); as msg) {
          <div class="note note-danger" role="alert">{{ msg }}</div>
        }
      </div>
      <div dialog-footer>
        <button erp-button type="button" (click)="formOpen.set(false)">Close</button>
        <button erp-button variant="primary" type="button" [loading]="submit.saving()" (click)="save()">Save cheque</button>
      </div>
    </erp-dialog>
  `,
  styles: [
    LINKS,
    `
    .day {
      width: 150px;
    }
    .form {
      display: grid;
      gap: var(--sp-3);
    }
    .pair {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: var(--sp-3);
    }
    .small {
      margin: 0;
      font-size: 13px;
    }
  `,
  ],
})
export class ChequesPage {
  private readonly api = inject(LedgerApi);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  private readonly ctx = inject(ContextStore);
  private readonly auth = inject(AuthStore);
  protected readonly lookups = inject(LookupApi);
  protected readonly partyLabel = partyLabel;
  protected readonly partyDetail = partyDetail;
  protected readonly canCreate = this.auth.can('acct.cheque.create');
  /** Writing a cheque posts the payment. */
  protected readonly canIssue = this.canCreate && this.auth.can('acct.cheque.post');

  protected readonly directions = [
    { value: null, label: 'All' },
    { value: 'in', label: 'Received' },
    { value: 'out', label: 'Issued' },
  ];
  protected readonly statuses = Object.entries(CHEQUE_STATUS).map(([value, s]) => ({ value, label: s.label }));
  protected readonly direction = signal<string | null>(null);
  protected readonly status = signal<string | null>(null);
  protected readonly dueBy = signal('');
  protected readonly list = listState<Cheque>((cursor) => this.api.cheques({ direction: this.direction(), status: this.status(), due_by: this.dueBy() }, cursor));
  protected readonly open = loadState<ReturnType<typeof chequeTotals>>();
  private readonly banks = loadState<BankAccount[]>([]);
  protected readonly bankOptions = computed(() => (this.banks.data() ?? []).filter((b) => b.kind === 'bank' && b.is_active).map((b) => ({ value: b.id, label: b.name })));

  protected readonly formOpen = signal(false);
  protected readonly dir = signal<'in' | 'out'>('in');
  protected readonly party = signal<PartyRef | null>(null);
  protected readonly amount = signal('');
  protected readonly chequeNo = signal('');
  protected readonly chequeDate = signal(today());
  protected readonly docDate = signal(today());
  protected readonly drawnOn = signal('');
  protected readonly notes = signal('');
  protected readonly bank = signal<string | null>(null);
  protected readonly problem = signal<string | null>(null);
  protected readonly submit = submitState();

  protected readonly columns: GridColumn<Cheque>[] = [
    { field: 'cheque_no', header: 'Cheque', width: '130px' },
    { field: 'direction', header: 'Kind', width: '100px', format: (c) => (c.direction === 'in' ? 'Received' : 'Issued') },
    { field: 'party_name', header: 'Customer or vendor' },
    { field: 'cheque_date', header: 'Dated', type: 'date', width: '120px' },
    { field: 'drawn_on', header: 'Bank', width: '140px' },
    { field: 'status', header: 'Status', type: 'badge', width: '180px', format: chequeStatusText, tone: (c) => CHEQUE_STATUS[c.status]?.tone ?? 'neutral' },
    { field: 'amount', header: 'Amount', type: 'money', width: '150px' },
  ];

  constructor() {
    this.banks.run(this.api.banks());
    effect(() => {
      this.direction();
      this.status();
      this.dueBy();
      this.ctx.companyId();
      this.list.reload();
    });
    effect(() => {
      this.ctx.companyId();
      untracked(() => this.loadOpen());
    });
  }

  private loadOpen(): void {
    const of = (status: string): ReturnType<LedgerApi['cheques']> => this.api.cheques({ status }, null);
    this.open.run(forkJoin([of('received'), of('deposited'), of('issued')]).pipe(map((p) => chequeTotals(p.flatMap((x) => x.data), today()))));
  }

  protected record(d: 'in' | 'out'): void {
    this.dir.set(d);
    this.party.set(null);
    for (const s of [this.amount, this.chequeNo, this.drawnOn, this.notes]) s.set('');
    this.chequeDate.set(today());
    this.docDate.set(today());
    this.bank.set(this.bankOptions()[0]?.value ?? null);
    this.problem.set(null);
    this.submit.reset();
    this.formOpen.set(true);
  }

  protected save(): void {
    const msg = chequeProblem({ direction: this.dir(), party: this.party(), chequeNo: this.chequeNo(), amount: this.amount(), chequeDate: this.chequeDate(), bank: this.bank() });
    this.problem.set(msg);
    if (msg) return;
    const out = this.dir() === 'out';
    const body = clean({
      direction: this.dir(),
      party_id: this.party()!.id,
      cheque_no: this.chequeNo().trim(),
      amount: this.amount(),
      doc_date: this.docDate(),
      cheque_date: this.chequeDate(),
      notes: this.notes().trim(),
      drawn_on: out ? undefined : this.drawnOn().trim(),
      bank_account_id: out ? this.bank()! : undefined,
    });
    this.submit.run(
      (key) => this.api.recordCheque(body, key),
      (c) => {
        this.formOpen.set(false);
        this.toast.success(`Cheque ${c.cheque_no} recorded`);
        this.list.reload();
        this.loadOpen();
      },
    );
  }

  protected pick(c: Cheque): void {
    void this.router.navigate(['/accounts/cheques', c.id]);
  }
}
