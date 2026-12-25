import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ToastService } from '../../core/notify/toast.service';
import { BadgeComponent, ButtonComponent, CardComponent, DecimalInputComponent, DialogComponent, ErrorStateComponent, FactsComponent, FormFieldComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent, SelectComponent, SkeletonComponent, StatusStepperComponent } from '../../shared/ui';
import { dateOnly } from '../../shared/util/dates';
import { dec, formatMoney } from '../../shared/util/decimal';
import { loadState, today } from '../../shared/util/load';
import { submitState } from '../../shared/util/submit';
import { chequeStatusText } from './cheques.page';
import { BankAccount, CHEQUE_STATUS, Cheque, LedgerApi, chequeActions, chequeSteps } from './ledger.api';
import { LINKS } from '../reports/link-style';

type Action = 'deposit' | 'clear' | 'bounce' | 'cancel';

const WORDS: Record<Action, { button: string; title: string; text: (c: Cheque) => string }> = {
  deposit: { button: 'Deposit in bank', title: 'Deposit the cheque', text: (c) => `Posts the receipt: ${c.party_name} owes ${formatMoney(c.amount)} less.` },
  clear: { button: 'Mark as cleared', title: 'The bank cleared it', text: () => 'The money is really in or out of the account. Reconciling the bank statement does this by itself.' },
  bounce: { button: 'Bounced', title: 'The cheque was returned', text: (c) => (c.direction === 'in' ? `The receipt is reversed and ${c.party_name} owes the amount again.` : `The payment is reversed and we owe ${c.party_name} again.`) },
  cancel: { button: 'Cancel cheque', title: 'Cancel this cheque?', text: (c) => (c.direction === 'in' ? 'It is given back and nothing is posted.' : 'It is stopped and the payment is reversed.') },
};

/** One cheque: where it stands, what can be done next and what it posted. */
@Component({
  selector: 'erp-cheque-detail-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, BadgeComponent, ButtonComponent, CardComponent, DecimalInputComponent, DialogComponent, ErrorStateComponent, FactsComponent, FormFieldComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent, SelectComponent, SkeletonComponent, StatusStepperComponent],
  template: `
    @if (cheque.error(); as err) {
      <erp-page-header title="Cheque" back="/accounts/cheques" backLabel="Cheques" />
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (!cheque.data()) {
      <erp-page-header title="Cheque" back="/accounts/cheques" backLabel="Cheques" />
      <erp-card><erp-skeleton [lines]="5" height="28px" /></erp-card>
    } @else {
      @let c = cheque.data()!;
      <erp-page-header [title]="'Cheque ' + c.cheque_no" [subtitle]="(c.direction === 'in' ? 'From ' : 'To ') + c.party_name + ' · ' + money(c.amount)" back="/accounts/cheques" backLabel="Cheques">
        <erp-badge header-badge [tone]="tone()">{{ statusText() }}</erp-badge>
        @for (a of actions(); track a) {
          <button erp-button [variant]="a === 'deposit' || a === 'clear' ? 'primary' : 'secondary'" type="button" (click)="ask(a)">{{ words[a].button }}</button>
        }
      </erp-page-header>
      <div class="doc-stack">
        @if (c.return_reason) {
          <div class="note note-danger">{{ c.status === 'cancelled' ? 'Cancelled' : 'Returned' }}: {{ c.return_reason }}</div>
        }
        @if (early()) {
          <div class="note note-info">Post-dated: the bank takes it from {{ day(c.cheque_date) }}.</div>
        }
        <erp-card><erp-status-stepper [steps]="steps()" [current]="c.status" /></erp-card>
        <div class="doc-split">
          <erp-card title="Cheque"><erp-facts [facts]="facts()" /></erp-card>
          <erp-card title="In the books" [flush]="true">
            <ul class="rows">
              @if (c.journal_id) {
                <li><a [routerLink]="['/accounts/journals', c.journal_id]">{{ c.direction === 'in' ? 'Receipt journal' : 'Payment journal' }}</a></li>
              }
              @if (c.return_journal_id) {
                <li><a [routerLink]="['/accounts/journals', c.return_journal_id]">Reversal journal</a></li>
              }
              @if (!c.journal_id) {
                <li class="muted">Nothing posted yet. The deposit posts the receipt.</li>
              }
            </ul>
          </erp-card>
        </div>
      </div>
    }

    <erp-dialog [title]="act() ? words[act()!].title : ''" [(visible)]="open" width="480px">
      @if (act() && cheque.data()) {
        <div class="form">
          <p class="muted">{{ words[act()!].text(cheque.data()!) }}</p>
          <erp-problem-note [problem]="submit.problem()" />
          <erp-form-field label="Date" [required]="true"><erp-input type="date" [(value)]="date" ariaLabel="Action date" /></erp-form-field>
          @if (act() === 'deposit') {
            <erp-form-field label="Deposit into" [required]="true"><erp-select [options]="bankOptions()" [value]="bank()" (valueChange)="bank.set($event)" ariaLabel="Deposit into" /></erp-form-field>
          }
          @if (act() === 'bounce' || act() === 'cancel') {
            <erp-form-field label="Reason" [required]="true"><erp-input [(value)]="reason" placeholder="e.g. Insufficient funds" ariaLabel="Reason" /></erp-form-field>
          }
          @if (act() === 'bounce') {
            <erp-form-field label="Charged by the bank" hint="Posted to bank charges."><erp-decimal-input [(value)]="charge" [precision]="2" ariaLabel="Bank charge" /></erp-form-field>
          }
        </div>
      }
      <div dialog-footer>
        <button erp-button type="button" (click)="open.set(false)">Go back</button>
        @if (act(); as a) {
          <button erp-button [variant]="a === 'bounce' || a === 'cancel' ? 'danger' : 'primary'" type="button" [disabled]="!ready()" [loading]="submit.saving()" (click)="run()">{{ words[a].button }}</button>
        }
      </div>
    </erp-dialog>
  `,
  styles: [
    LINKS,
    `
    .form {
      display: grid;
      gap: var(--sp-3);
    }
    .form p {
      margin: 0;
    }
  `,
  ],
})
export class ChequeDetailPage {
  private readonly api = inject(LedgerApi);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);
  protected readonly words = WORDS;
  readonly id = input.required<string>();

  protected readonly cheque = loadState<Cheque>();
  private readonly banks = loadState<BankAccount[]>([]);
  protected readonly bankOptions = computed(() => (this.banks.data() ?? []).filter((b) => b.kind === 'bank' && b.is_active).map((b) => ({ value: b.id, label: b.name })));
  protected readonly statusText = computed(() => (this.cheque.data() ? chequeStatusText(this.cheque.data()!) : ''));
  protected readonly tone = computed(() => CHEQUE_STATUS[this.cheque.data()?.status ?? '']?.tone ?? 'neutral');
  protected readonly steps = computed(() => (this.cheque.data() ? chequeSteps(this.cheque.data()!) : []));
  protected readonly early = computed(() => this.cheque.data()?.status === 'received' && dateOnly(this.cheque.data()!.cheque_date) > today());
  /** Depositing and clearing need the right to post; taking a cheque back needs the right to cancel. */
  protected readonly actions = computed<Action[]>(() =>
    this.cheque.data() ? chequeActions(this.cheque.data()!).filter((a) => this.auth.can(a === 'deposit' || a === 'clear' ? 'acct.cheque.post' : 'acct.cheque.cancel')).reverse() : [],
  );
  protected readonly facts = computed<[string, string][]>(() => {
    const c = this.cheque.data();
    if (!c) return [];
    const bank = (this.banks.data() ?? []).find((b) => b.id === c.bank_account_id)?.name;
    const f: [string, string][] = [
      [c.direction === 'in' ? 'Received from' : 'Paid to', c.party_name],
      ['Amount', formatMoney(c.amount)],
      ['Date on the cheque', dateOnly(c.cheque_date)],
      [c.direction === 'in' ? 'Received on' : 'Written on', dateOnly(c.doc_date)],
      ['Record number', c.doc_no],
    ];
    if (c.drawn_on) f.push(['Drawn on', c.drawn_on]);
    if (bank) f.push(['Our bank account', bank]);
    if (c.deposit_date) f.push(['Deposited on', dateOnly(c.deposit_date)]);
    if (c.cleared_date) f.push(['Cleared on', dateOnly(c.cleared_date)]);
    if (c.returned_date) f.push([c.status === 'cancelled' ? 'Cancelled on' : 'Returned on', dateOnly(c.returned_date)]);
    if (c.reference) f.push(['Reference', c.reference]);
    if (c.notes) f.push(['Note', c.notes]);
    return f;
  });

  protected readonly act = signal<Action | null>(null);
  protected readonly open = signal(false);
  protected readonly date = signal(today());
  protected readonly bank = signal<string | null>(null);
  protected readonly reason = signal('');
  protected readonly charge = signal('');
  protected readonly submit = submitState();
  protected readonly ready = computed(() => {
    const a = this.act();
    return !!this.date() && (a !== 'deposit' || !!this.bank()) && ((a !== 'bounce' && a !== 'cancel') || !!this.reason().trim());
  });

  constructor() {
    if (this.auth.can('acct.bank_account.view') || this.auth.can('acct.cheque.create')) this.banks.run(this.api.banks());
    effect(() => {
      this.id();
      untracked(() => this.load());
    });
  }

  protected load(): void {
    this.cheque.run(this.api.cheque(this.id()));
  }

  protected money(v: string): string {
    return formatMoney(v);
  }

  protected day(s: string | null): string {
    return dateOnly(s);
  }

  protected ask(a: Action): void {
    const c = this.cheque.data()!;
    this.act.set(a);
    this.date.set(a === 'deposit' && dateOnly(c.cheque_date) > today() ? dateOnly(c.cheque_date) : today());
    this.bank.set(c.bank_account_id ?? this.bankOptions()[0]?.value ?? null);
    this.reason.set('');
    this.charge.set('');
    this.submit.reset();
    this.open.set(true);
  }

  protected run(): void {
    const a = this.act()!;
    const body = {
      date: this.date(),
      ...(a === 'deposit' ? { bank_account_id: this.bank()! } : {}),
      ...(this.reason().trim() ? { reason: this.reason().trim() } : {}),
      ...(a === 'bounce' && dec(this.charge() || '0').gt(0) ? { bank_charge: this.charge() } : {}),
    };
    this.submit.run(
      () => this.api.chequeAction(this.cheque.data()!, a, body),
      (r) => {
        this.open.set(false);
        this.toast.success(`Cheque ${r.cheque_no}: ${CHEQUE_STATUS[r.status]?.label ?? r.status}`);
        this.load();
      },
    );
  }
}
