import { ChangeDetectionStrategy, Component, computed, effect, inject, input, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { LookupApi, PartyRef } from '../../shared/data/lookup.api';
import { PrintService } from '../../shared/data/print.service';
import { DayPipe, MoneyPipe } from '../../shared/pipes/format.pipes';
import { BadgeComponent, ButtonComponent, CardComponent, ErrorStateComponent, PageHeaderComponent, SkeletonComponent, Tone } from '../../shared/ui';
import { dec, sub, toFixed } from '../../shared/util/decimal';
import { loadState, today } from '../../shared/util/load';
import { LedgerPage, PARTY_LEDGER_PERMISSIONS, PartiesApi } from '../parties/parties.api';
import { LoanInstallment, LoanResult, LoansApi } from './loans.api';

/** State of one installment on a day. */
export function installmentState(i: LoanInstallment, on: string): { label: string; tone: Tone } {
  if (i.paid || dec(i.open_amount).lte(0)) return { label: 'Paid', tone: 'success' };
  if (i.due_date.slice(0, 10) < on) return { label: 'Late', tone: 'danger' };
  if (dec(i.open_amount).lt(dec(i.amount))) return { label: 'Partly paid', tone: 'warning' };
  return { label: 'Not due', tone: 'neutral' };
}

/** One loan: what is left, every installment, and the money that came back. */
@Component({
  selector: 'erp-loan-detail-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, DayPipe, MoneyPipe, BadgeComponent, ButtonComponent, CardComponent, ErrorStateComponent, PageHeaderComponent, SkeletonComponent],
  template: `
    @if (loan.error(); as err) {
      <erp-page-header title="Loan" back="/credit/loans" backLabel="Cash lent" />
      <erp-error-state [problem]="err" (retry)="load(id())" />
    } @else if (!loan.data()) {
      <erp-card><erp-skeleton [lines]="6" height="24px" /></erp-card>
    } @else {
      @let l = loan.data()!;
      <erp-page-header [title]="'Loan ' + l.doc_no" [subtitle]="(party.data()?.name ?? '') + ', lent on ' + (l.doc_date | day)" [back]="['/credit/customers', l.party_id]" [backLabel]="party.data()?.name ?? 'Customer'">
        <erp-badge header-badge [tone]="status().tone">{{ status().label }}</erp-badge>
        @if (open() && canReceive()) {
          <a erp-button variant="primary" routerLink="/credit/receive" [queryParams]="{ party_id: l.party_id, purpose: 'loan' }">Receive repayment</a>
        }
      </erp-page-header>
      <div class="kpis">
        <div><b>{{ l.principal | money }}</b><span>Lent</span></div>
        <div class="good"><b>{{ repaid() | money }}</b><span>Came back</span></div>
        <div><b>{{ l.outstanding | money }}</b><span>Still owed</span></div>
        <div><b>{{ l.installments_paid }} <small>of {{ l.schedule.length }}</small></b><span>Installments paid</span></div>
      </div>
      <div class="two">
        <erp-card title="Installments" [flush]="true">
          <div class="scroll">
            <table class="erp-table" aria-label="Installments">
              <thead><tr><th>No.</th><th>Due</th><th class="num">Amount</th><th class="num">Still owed</th><th>Status</th></tr></thead>
              <tbody>
                @for (i of l.schedule; track i.installment_no) {
                  @let s = state(i);
                  <tr>
                    <td>{{ i.installment_no }}</td>
                    <td>{{ i.due_date | day }}</td>
                    <td class="num">{{ i.amount | money }}</td>
                    <td class="num">{{ i.open_amount | money }}</td>
                    <td><erp-badge [tone]="s.tone">{{ s.label }}</erp-badge></td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        </erp-card>
        @if (canLedger()) {
          <erp-card title="Repayments" [subtitle]="many() ? 'All loans of this customer, newest first' : 'Newest first'" [flush]="true">
            @if (ledger.error(); as err) {
              <erp-error-state [problem]="err" (retry)="loadLedger(l.party_id)" />
            } @else {
              <ul class="rows">
                @for (r of repayments(); track r.id) {
                  <li>
                    <div class="grow">
                      <strong>{{ r.doc_no }}</strong>
                      <div class="muted">{{ r.date | day }}</div>
                    </div>
                    <span class="num">{{ r.credit | money }}</span>
                    @if (canPrint()) {
                      <button erp-button size="sm" variant="ghost" type="button" [attr.aria-label]="'Print ' + r.doc_no" (click)="print.print('acct.payment', r.source_id)">Print</button>
                    }
                  </li>
                } @empty {
                  <li class="muted">Nothing has come back yet.</li>
                }
              </ul>
            }
          </erp-card>
        }
      </div>
    }
  `,
  styles: `
    .two {
      display: grid;
      grid-template-columns: minmax(0, 1fr) 340px;
      gap: var(--sp-4);
      align-items: start;
    }
    @media (max-width: 1100px) {
      .two {
        grid-template-columns: minmax(0, 1fr);
      }
    }
    .scroll {
      overflow-x: auto;
    }
    @media (max-width: 720px) { .scroll > table { min-width: 620px; } }
    .grow {
      flex: 1;
    }
  `,
})
export class LoanDetailPage {
  private readonly api = inject(LoansApi);
  private readonly parties = inject(PartiesApi);
  private readonly lookups = inject(LookupApi);
  private readonly auth = inject(AuthStore);
  protected readonly print = inject(PrintService);

  readonly id = input.required<string>();

  protected readonly loan = loadState<LoanResult>();
  protected readonly party = loadState<PartyRef>();
  protected readonly ledger = loadState<LedgerPage>();
  protected readonly canReceive = computed(() => this.auth.can('acct.receipt.post') || this.auth.can('sales.loan.post'));
  protected readonly canLedger = computed(() => PARTY_LEDGER_PERMISSIONS.some((p) => this.auth.can(p)));
  protected readonly canPrint = computed(() => this.auth.can('acct.receipt.print') || this.auth.can('acct.payment.print'));
  protected readonly open = computed(() => dec(this.loan.data()?.outstanding).gt(0));
  protected readonly repaid = computed(() => toFixed(sub(this.loan.data()?.principal, this.loan.data()?.outstanding), 2));
  protected readonly status = computed<{ label: string; tone: Tone }>(() => {
    if (!this.open()) return { label: 'Repaid', tone: 'success' };
    return (this.loan.data()?.schedule ?? []).some((i) => this.state(i).label === 'Late') ? { label: 'Late', tone: 'danger' } : { label: 'On time', tone: 'info' };
  });
  /** The server settles installments, not loans, so with several loans the repayments are the customer's. */
  protected readonly many = computed(() => (this.ledger.data()?.items ?? []).filter((r) => dec(r.debit).gt(0)).length > 1);
  protected readonly repayments = computed(() => (this.ledger.data()?.items ?? []).filter((r) => dec(r.credit).gt(0)).reverse());

  constructor() {
    effect(() => {
      const id = this.id();
      untracked(() => this.load(id));
    });
  }

  protected load(id: string): void {
    this.loan.run(this.api.get(id), (l) => {
      this.party.run(this.lookups.party(l.party_id));
      this.loadLedger(l.party_id);
    });
  }

  protected loadLedger(partyId: string): void {
    if (this.canLedger()) this.ledger.run(this.parties.ledger(partyId, 'loan', '2000-01-01', today(), null));
  }

  protected state(i: LoanInstallment): { label: string; tone: Tone } {
    return installmentState(i, today());
  }
}
