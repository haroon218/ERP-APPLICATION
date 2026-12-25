import { ChangeDetectionStrategy, Component, effect, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import { BadgeComponent, ButtonComponent, CardComponent, EmptyStateComponent, ErrorStateComponent, SkeletonComponent } from '../../shared/ui';
import { dateOnly } from '../../shared/util/dates';
import { listState, today } from '../../shared/util/load';
import { LedgerApi, StatementLineRow } from './ledger.api';
import { PeriodPickerComponent } from './period-picker';
import { yearStart } from './statements.page';
import { LINKS } from '../reports/link-style';

export const MATCH_KIND: Record<string, string> = { auto: 'Matched by itself', manual: 'Matched by hand', journal: 'Posted from here' };

/** Every line imported from the bank's statements and the entry it is matched to; a wrong match can be undone. */
@Component({
  selector: 'erp-statement-lines',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MoneyPipe, BadgeComponent, ButtonComponent, CardComponent, EmptyStateComponent, ErrorStateComponent, SkeletonComponent, PeriodPickerComponent],
  template: `
    <erp-card [flush]="true">
      <div class="toolbar">
        <div class="seg" role="group" aria-label="Which lines">
          @for (s of statuses; track s.value) {
            <button type="button" [attr.aria-pressed]="status() === s.value" (click)="status.set(s.value)">{{ s.label }}</button>
          }
        </div>
        <erp-period-picker class="end" [(from)]="from" [(to)]="to" />
      </div>
      @if (list.error(); as err) {
        <erp-error-state [problem]="err" (retry)="list.reload()" />
      } @else if (list.loading() && !list.rows().length) {
        <div class="pad"><erp-skeleton [lines]="6" height="28px" /></div>
      } @else if (!list.rows().length) {
        <erp-empty-state title="No statement lines" message="Import the bank's statement under Reconcile; its lines are kept here." />
      } @else {
        <div class="scroll">
          <table class="erp-table" aria-label="Statement lines">
            <thead>
              <tr><th>Date</th><th>Description</th><th>Reference</th><th class="num">Amount</th><th class="num">Bank balance</th><th>Matched to</th><th><span class="sr-only">Action</span></th></tr>
            </thead>
            <tbody>
              @for (s of list.rows(); track s.id) {
                <tr>
                  <td>{{ day(s.txn_date) }}</td>
                  <td>{{ s.description }}</td>
                  <td>{{ s.reference }}</td>
                  <td class="num" [class.out]="s.amount.startsWith('-')">{{ s.amount | money }}</td>
                  <td class="num">{{ s.balance ? (s.balance | money) : '' }}</td>
                  <td>
                    @if (s.matched_line_id) {
                      <erp-badge tone="success">{{ kind(s) }}</erp-badge>
                      @if (s.matched_journal_id) {
                        <a class="open" [routerLink]="['/accounts/journals', s.matched_journal_id]">Open entry</a>
                      }
                    } @else {
                      <erp-badge tone="warning">Not matched</erp-badge>
                    }
                  </td>
                  <td class="act">
                    @if (s.matched_line_id && canEdit) {
                      <button erp-button size="sm" variant="ghost" type="button" [loading]="busy() === s.id" (click)="unmatch(s)">Undo match</button>
                    }
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
        @if (list.hasMore()) {
          <div class="pad"><button erp-button size="sm" type="button" [loading]="list.loading()" (click)="list.more()">Load more</button></div>
        }
      }
    </erp-card>
  `,
  styles: [
    LINKS,
    `
    .pad {
      padding: var(--sp-3) var(--sp-4);
    }
    .scroll {
      overflow-x: auto;
    }
    table {
      min-width: 860px;
    }
    .out {
      color: var(--danger);
    }
    .open {
      margin-inline-start: 8px;
      font-size: 13px;
    }
    .act {
      width: 1%;
      white-space: nowrap;
    }
  `,
  ],
})
export class StatementLinesComponent {
  private readonly api = inject(LedgerApi);
  private readonly toast = inject(ToastService);
  protected readonly canEdit = inject(AuthStore).can('acct.bank_reconciliation.edit');
  readonly id = input.required<string>();

  protected readonly statuses = [
    { value: null, label: 'All' },
    { value: 'unmatched', label: 'Not matched' },
    { value: 'matched', label: 'Matched' },
  ];
  protected readonly status = signal<string | null>(null);
  protected readonly from = signal(yearStart(today()));
  protected readonly to = signal(today());
  protected readonly busy = signal<string | null>(null);
  protected readonly list = listState<StatementLineRow>((c) => this.api.statementLines(this.id(), { status: this.status(), from: this.from(), to: this.to() }, c));

  constructor() {
    effect(() => {
      this.id();
      this.status();
      this.from();
      this.to();
      this.list.reload();
    });
  }

  protected day(s: string | null): string {
    return dateOnly(s);
  }

  protected kind(s: StatementLineRow): string {
    return MATCH_KIND[s.match_kind] ?? 'Matched';
  }

  protected unmatch(s: StatementLineRow): void {
    this.busy.set(s.id);
    this.api.unmatch(s.id).subscribe({
      next: () => {
        this.busy.set(null);
        this.toast.success('Match undone', 'The entry is open for matching again.');
        this.list.reload();
      },
      error: (e: unknown) => {
        this.busy.set(null);
        this.toast.problem(toProblem(e));
      },
    });
  }
}
