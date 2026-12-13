import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { toProblem } from '../../core/errors/problem';
import { newIdempotencyKey } from '../../core/http/interceptors';
import { ToastService } from '../../core/notify/toast.service';
import { LookupApi, PartyRef, partyDetail, partyLabel } from '../../shared/data/lookup.api';
import { AutocompleteComponent, ButtonComponent, CardComponent, DecimalInputComponent, DialogComponent, FormFieldComponent, InputComponent, PageHeaderComponent, SelectComponent } from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { dateOnly } from '../../shared/util/dates';
import { formatMoney } from '../../shared/util/decimal';
import { listState, loadState, today } from '../../shared/util/load';
import { BankAccount, CHEQUE_STATUS, Cheque, LedgerApi, chequeActions, chequeProblem } from './ledger.api';

const ACTION_LABEL: Record<string, string> = { deposit: 'Deposit in bank', clear: 'Cleared', bounce: 'Bounced', cancel: 'Cancel' };

/**
 * Accounts → Cheques: cheques received from customers (in hand → deposited → cleared or bounced) and cheques
 * issued to vendors (issued → cleared, bounced or stopped). A post-dated cheque waits in hand until its date.
 * Depositing a customer's cheque posts the receipt; a bounce reverses it and the customer owes again.
 */
@Component({
  selector: 'erp-cheques-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AutocompleteComponent, ButtonComponent, CardComponent, DecimalInputComponent, DialogComponent, FormFieldComponent, InputComponent, PageHeaderComponent, SelectComponent, DataGridComponent],
  template: `
    <erp-page-header title="Cheques" subtitle="Received from customers and issued to vendors, including post-dated ones">
      @if (canCreate) {
        <button erp-button type="button" (click)="record('out')">Issue a cheque</button>
        <button erp-button variant="primary" type="button" (click)="record('in')">Receive a cheque</button>
      }
    </erp-page-header>
    <erp-card [flush]="true">
      <div class="bar">
        <erp-select [options]="directions" [value]="direction()" (valueChange)="direction.set($event)" [clearable]="true" placeholder="Received and issued" ariaLabel="Direction" />
        <erp-select [options]="statuses" [value]="status()" (valueChange)="status.set($event)" [clearable]="true" placeholder="Any status" ariaLabel="Status" />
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

    <erp-dialog [title]="dir() === 'in' ? 'Receive a cheque' : 'Issue a cheque'" [(visible)]="formOpen" width="620px">
      <div class="form">
        <erp-form-field [label]="dir() === 'in' ? 'From customer' : 'To vendor'" [required]="true">
          <erp-autocomplete [search]="dir() === 'in' ? lookups.searchCustomers : lookups.searchVendors" [display]="partyLabel" [detail]="partyDetail" [(selected)]="party" ariaLabel="Party" />
        </erp-form-field>
        <erp-form-field label="Amount" [required]="true"><erp-decimal-input [(value)]="amount" [precision]="2" ariaLabel="Amount" /></erp-form-field>
        <erp-form-field label="Cheque number" [required]="true"><erp-input [(value)]="chequeNo" ariaLabel="Cheque number" /></erp-form-field>
        <erp-form-field label="Date on the cheque" [required]="true" hint="A later date makes it post-dated."><erp-input type="date" [(value)]="chequeDate" ariaLabel="Cheque date" /></erp-form-field>
        @if (dir() === 'in') {
          <erp-form-field label="Bank it is drawn on"><erp-input [(value)]="drawnOn" placeholder="e.g. HBL" ariaLabel="Drawn on" /></erp-form-field>
        } @else {
          <erp-form-field label="Our bank account" [required]="true"><erp-select [options]="bankOptions()" [value]="bank()" (valueChange)="bank.set($event)" ariaLabel="Bank account" /></erp-form-field>
        }
        <erp-form-field label="Received / written on"><erp-input type="date" [(value)]="docDate" ariaLabel="Document date" /></erp-form-field>
        @if (problem(); as msg) {
          <p class="err" role="alert">{{ msg }}</p>
        }
      </div>
      <div dialog-footer>
        <button erp-button type="button" (click)="formOpen.set(false)">Close</button>
        <button erp-button variant="primary" type="button" [loading]="busy()" (click)="save()">Save cheque</button>
      </div>
    </erp-dialog>

    <erp-dialog [title]="sel() ? 'Cheque ' + sel()!.cheque_no + ' · ' + sel()!.party_name : ''" [(visible)]="actOpen" width="560px">
      @if (sel(); as c) {
        <p>{{ money(c.amount) }} · dated {{ day(c.cheque_date) }} · {{ statusText(c) }}</p>
        @if (actions().length && canPost) {
          <div class="form">
            <erp-form-field label="Date"><erp-input type="date" [(value)]="actDate" ariaLabel="Action date" /></erp-form-field>
            @if (c.status === 'received') {
              <erp-form-field label="Deposit into"><erp-select [options]="bankOptions()" [value]="bank()" (valueChange)="bank.set($event)" ariaLabel="Deposit into" /></erp-form-field>
            }
            <erp-form-field label="Reason (bounce or cancel)" class="wide"><erp-input [(value)]="reason" ariaLabel="Reason" /></erp-form-field>
          </div>
        } @else {
          <p class="muted">Nothing more to do with this cheque.</p>
        }
        @if (problem(); as msg) {
          <p class="err" role="alert">{{ msg }}</p>
        }
      }
      <div dialog-footer>
        <button erp-button type="button" (click)="actOpen.set(false)">Close</button>
        @if (canPost) {
          @for (a of actions(); track a) {
            <button erp-button [variant]="a === 'bounce' || a === 'cancel' ? 'danger' : 'primary'" type="button" [loading]="busy()" (click)="act(a)">{{ label(a) }}</button>
          }
        }
      </div>
    </erp-dialog>
  `,
  styles: `
    .bar {
      display: grid;
      grid-template-columns: 220px 200px;
      gap: var(--sp-3);
      padding: var(--sp-3);
    }
    .form {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: var(--sp-3) var(--sp-4);
    }
    .wide,
    .err {
      grid-column: 1 / -1;
    }
    .err {
      color: var(--danger);
      font-size: 13px;
      margin: 0;
    }
  `,
})
export class ChequesPage {
  private readonly api = inject(LedgerApi);
  private readonly toast = inject(ToastService);
  private readonly ctx = inject(ContextStore);
  private readonly auth = inject(AuthStore);
  protected readonly lookups = inject(LookupApi);
  protected readonly partyLabel = partyLabel;
  protected readonly partyDetail = partyDetail;
  protected readonly canCreate = this.auth.can('acct.cheque.create');
  protected readonly canPost = this.auth.can('acct.cheque.post');

  protected readonly directions = [
    { value: 'in', label: 'Received' },
    { value: 'out', label: 'Issued' },
  ];
  protected readonly statuses = Object.entries(CHEQUE_STATUS).map(([value, s]) => ({ value, label: s.label }));
  protected readonly direction = signal<string | null>(null);
  protected readonly status = signal<string | null>(null);
  protected readonly list = listState<Cheque>((cursor) => this.api.cheques({ direction: this.direction(), status: this.status() }, cursor));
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
  protected readonly bank = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly problem = signal<string | null>(null);
  private key = newIdempotencyKey();

  protected readonly actOpen = signal(false);
  protected readonly sel = signal<Cheque | null>(null);
  protected readonly actDate = signal(today());
  protected readonly reason = signal('');
  protected readonly actions = computed(() => (this.sel() ? chequeActions(this.sel()!) : []));

  protected readonly columns: GridColumn<Cheque>[] = [
    { field: 'cheque_no', header: 'Cheque', width: '120px' },
    { field: 'direction', header: 'Kind', width: '100px', format: (c) => (c.direction === 'in' ? 'Received' : 'Issued') },
    { field: 'party_name', header: 'Customer or vendor' },
    { field: 'cheque_date', header: 'Dated', type: 'date', width: '110px' },
    { field: 'drawn_on', header: 'Bank', width: '130px' },
    { field: 'amount', header: 'Amount', type: 'money', width: '130px' },
    { field: 'status', header: 'Status', type: 'badge', width: '140px', format: (c) => this.statusText(c), tone: (c) => CHEQUE_STATUS[c.status]?.tone ?? 'neutral' },
  ];

  constructor() {
    this.banks.run(this.api.banks());
    effect(() => {
      this.direction();
      this.status();
      this.ctx.companyId();
      this.list.reload();
    });
  }

  protected statusText(c: Cheque): string {
    const s = CHEQUE_STATUS[c.status]?.label ?? c.status;
    return c.post_dated && c.status === 'received' ? `${s} (post-dated)` : s;
  }

  protected money(v: string): string {
    return formatMoney(v);
  }

  protected day(s: string | null): string {
    return dateOnly(s);
  }

  protected label(a: string): string {
    return ACTION_LABEL[a] ?? a;
  }

  protected record(d: 'in' | 'out'): void {
    this.dir.set(d);
    this.party.set(null);
    for (const s of [this.amount, this.chequeNo, this.drawnOn]) s.set('');
    this.chequeDate.set(today());
    this.docDate.set(today());
    this.bank.set(this.bankOptions()[0]?.value ?? null);
    this.problem.set(null);
    this.formOpen.set(true);
  }

  protected save(): void {
    const v = { direction: this.dir(), party: this.party(), chequeNo: this.chequeNo(), amount: this.amount(), chequeDate: this.chequeDate(), bank: this.bank() };
    const msg = chequeProblem(v);
    this.problem.set(msg);
    if (msg || this.busy()) return;
    this.busy.set(true);
    this.api
      .recordCheque(
        {
          direction: this.dir(),
          party_id: this.party()!.id,
          cheque_no: this.chequeNo().trim(),
          amount: this.amount(),
          doc_date: this.docDate(),
          cheque_date: this.chequeDate(),
          ...(this.dir() === 'in' ? { drawn_on: this.drawnOn().trim() } : { bank_account_id: this.bank()! }),
        },
        this.key,
      )
      .subscribe({
        next: (c) => {
          this.busy.set(false);
          this.key = newIdempotencyKey();
          this.formOpen.set(false);
          this.toast.success(`Cheque ${c.cheque_no} recorded`);
          this.list.reload();
        },
        error: (e: unknown) => {
          this.busy.set(false);
          const p = toProblem(e);
          this.problem.set(p.detail ?? p.title);
        },
      });
  }

  protected pick(c: Cheque): void {
    this.sel.set(c);
    this.actDate.set(today());
    this.reason.set('');
    this.bank.set(this.bankOptions()[0]?.value ?? null);
    this.problem.set(null);
    this.actOpen.set(true);
  }

  protected act(a: string): void {
    const c = this.sel();
    if (!c || this.busy()) return;
    if ((a === 'bounce' || a === 'cancel') && !this.reason().trim()) {
      this.problem.set('Say why.');
      return;
    }
    this.busy.set(true);
    const body = { date: this.actDate(), ...(a === 'deposit' && this.bank() ? { bank_account_id: this.bank()! } : {}), ...(this.reason().trim() ? { reason: this.reason().trim() } : {}) };
    this.api.chequeAction(c, a, body).subscribe({
      next: (r) => {
        this.busy.set(false);
        this.actOpen.set(false);
        this.toast.success(`Cheque ${r.cheque_no}: ${CHEQUE_STATUS[r.status]?.label ?? r.status}`);
        this.list.reload();
      },
      error: (e: unknown) => {
        this.busy.set(false);
        const p = toProblem(e);
        this.problem.set(p.detail ?? p.title);
      },
    });
  }
}
