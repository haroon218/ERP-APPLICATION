import { ChangeDetectionStrategy, Component, computed, effect, inject, input, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { DayPipe, MoneyPipe } from '../../shared/pipes/format.pipes';
import { ButtonComponent, EmptyStateComponent, ErrorStateComponent, SkeletonComponent } from '../../shared/ui';
import { OpenItem } from '../../shared/util/allocation';
import { dec, sum, toFixed } from '../../shared/util/decimal';
import { loadState, today } from '../../shared/util/load';
import { LedgerPage, PartiesApi } from '../parties/parties.api';

/** What is still open on each loan, by its number (installments of one loan share it). */
export function loanOpen(items: OpenItem[]): Map<string, { open: string; next: string }> {
  const out = new Map<string, { open: string; next: string }>();
  for (const i of items) {
    if (dec(i.open_amount).lte(0)) continue;
    const cur = out.get(i.doc_no);
    out.set(i.doc_no, { open: toFixed(sum([cur?.open, i.open_amount]), 2), next: !cur || i.due_date < cur.next ? i.due_date : cur.next });
  }
  return out;
}

/** Cash lent to one customer: each loan with what is left on it. A row opens the loan. */
@Component({
  selector: 'erp-loans-card',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, DayPipe, MoneyPipe, ButtonComponent, EmptyStateComponent, ErrorStateComponent, SkeletonComponent],
  template: `
    @if (ledger.error(); as err) {
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (ledger.loading() && !ledger.data()) {
      <div class="pad"><erp-skeleton [lines]="3" height="22px" /></div>
    } @else if (!loans().length) {
      <erp-empty-state title="No cash lent" message="Money you lend to this customer is kept apart from their bills.">
        @if (canLend()) {
          <a erp-button routerLink="/credit/lend" [queryParams]="{ party_id: partyId() }">Lend cash</a>
        }
      </erp-empty-state>
    } @else {
      <div class="scroll">
        <table class="erp-table" aria-label="Loans">
          <thead><tr><th>Loan</th><th>Date</th><th class="num">Lent</th><th class="num">Still owed</th><th>Next due</th></tr></thead>
          <tbody>
            @for (l of loans(); track l.id) {
              <tr class="go" tabindex="0" (click)="open(l.source_id)" (keydown.enter)="open(l.source_id)">
                <td><strong>{{ l.doc_no }}</strong></td>
                <td>{{ l.date | day }}</td>
                <td class="num">{{ l.debit | money }}</td>
                <td class="num">{{ (left().get(l.doc_no)?.open ?? '0') | money }}</td>
                <td>{{ left().get(l.doc_no)?.next ?? 'Repaid' }}</td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    }
  `,
  styles: `
    .pad {
      padding: var(--sp-4);
    }
    .scroll {
      overflow-x: auto;
    }
    @media (max-width: 720px) { .scroll > table { min-width: 620px; } }
    .go {
      cursor: pointer;
    }
  `,
})
export class LoansCardComponent {
  private readonly api = inject(PartiesApi);
  private readonly auth = inject(AuthStore);
  private readonly router = inject(Router);

  readonly partyId = input.required<string>();
  /** Unpaid installments from the customer's outstanding. */
  readonly items = input<OpenItem[]>([]);

  protected readonly ledger = loadState<LedgerPage>();
  protected readonly loans = computed(() => (this.ledger.data()?.items ?? []).filter((r) => r.doc_type === 'sales.loan' && dec(r.debit).gt(0)).reverse());
  protected readonly left = computed(() => loanOpen(this.items()));
  protected readonly canLend = computed(() => this.auth.can('sales.loan.post'));

  constructor() {
    effect(() => {
      this.partyId();
      untracked(() => this.load());
    });
  }

  protected load(): void {
    this.ledger.run(this.api.ledger(this.partyId(), 'loan', '2000-01-01', today(), null));
  }

  protected open(id: string): void {
    void this.router.navigate(['/credit/loans', id]);
  }
}
