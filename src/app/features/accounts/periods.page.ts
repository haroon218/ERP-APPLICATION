import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Observable } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import { BadgeComponent, ButtonComponent, CardComponent, DialogComponent, ErrorStateComponent, FormFieldComponent, InputComponent, PageHeaderComponent, SkeletonComponent } from '../../shared/ui';
import { loadState } from '../../shared/util/load';
import { FiscalPeriod, LedgerApi, YearClosing, fiscalYears } from './ledger.api';

/**
 * Accounts → Periods and year end. Closing a month stops postings dated in it (an accountant with the
 * right can still post to a soft-closed month); only the latest closed month can be reopened. Closing the
 * year moves its profit into retained earnings with a closing journal; reopening reverses that journal.
 */
@Component({
  selector: 'erp-periods-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MoneyPipe, BadgeComponent, ButtonComponent, CardComponent, DialogComponent, ErrorStateComponent, FormFieldComponent, InputComponent, PageHeaderComponent, SkeletonComponent],
  template: `
    <erp-page-header title="Periods and year end" subtitle="Lock finished months and close the financial year" />
    @if (periods.error(); as err) {
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (!periods.data()) {
      <erp-card><erp-skeleton [lines]="6" height="28px" /></erp-card>
    } @else {
      <div class="doc-stack">
        @for (y of years(); track y.id) {
          <erp-card [title]="'Financial year ' + y.name" [flush]="true">
            <div class="head">
              <span class="muted">{{ y.start }} to {{ y.end }} · {{ y.open }} of {{ y.total }} months open</span>
              @if (closingOf(y.id); as c) {
                @if (c.status === 'closed') {
                  <erp-badge tone="success">Closed · profit {{ c.net_profit | money }}</erp-badge>
                  @if (canYear) {
                    <button erp-button size="sm" variant="danger" type="button" (click)="askReopen(c)">Reopen year</button>
                  }
                }
              } @else if (canYear) {
                <button erp-button size="sm" type="button" (click)="askClose(y.id, y.name)">Close year</button>
              }
            </div>
            <table class="erp-table" [attr.aria-label]="'Months of ' + y.name">
              <thead><tr><th>Month</th><th>From</th><th>To</th><th>Status</th><th><span class="sr-only">Action</span></th></tr></thead>
              <tbody>
                @for (p of monthsOf(y.id); track p.id) {
                  <tr>
                    <td>{{ p.period_no }}</td>
                    <td>{{ p.start_date }}</td>
                    <td>{{ p.end_date }}</td>
                    <td><erp-badge [tone]="p.status === 'open' ? 'success' : 'neutral'">{{ p.status === 'open' ? 'Open' : 'Closed' }}</erp-badge></td>
                    <td class="act">
                      @if (p.status === 'open' && canClose) {
                        <button erp-button size="sm" variant="ghost" type="button" [loading]="busy() === p.id" (click)="close(p)">Close month</button>
                      } @else if (p.status !== 'open' && canReopen) {
                        <button erp-button size="sm" variant="ghost" type="button" [loading]="busy() === p.id" (click)="reopen(p)">Reopen</button>
                      }
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </erp-card>
        }
      </div>
    }

    <erp-dialog [title]="yearMode() === 'close' ? 'Close financial year ' + yearName() + '?' : 'Reopen the year?'" [(visible)]="yearOpen">
      @if (yearMode() === 'close') {
        <p>The year's income and expenses are moved into retained earnings with a closing journal. New postings dated in the year are refused until it is reopened.</p>
        <erp-form-field label="Note"><erp-input [(value)]="note" ariaLabel="Note" /></erp-form-field>
      } @else {
        <p>The closing journal is reversed and the year takes postings again.</p>
        <erp-form-field label="Reason" [required]="true"><erp-input [(value)]="note" ariaLabel="Reason" /></erp-form-field>
      }
      <div dialog-footer>
        <button erp-button type="button" (click)="yearOpen.set(false)">Go back</button>
        <button erp-button [variant]="yearMode() === 'close' ? 'primary' : 'danger'" type="button" [disabled]="yearMode() === 'reopen' && !note().trim()" [loading]="!!busy()" (click)="confirmYear()">
          {{ yearMode() === 'close' ? 'Close year' : 'Reopen year' }}
        </button>
      </div>
    </erp-dialog>
  `,
  styles: `
    .head {
      display: flex;
      gap: var(--sp-3);
      align-items: center;
      padding: var(--sp-3);
      flex-wrap: wrap;
    }
    .act {
      width: 1%;
      white-space: nowrap;
      text-align: right;
    }
  `,
})
export class PeriodsPage {
  private readonly api = inject(LedgerApi);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);
  protected readonly canClose = this.auth.can('core.fiscal_period.close');
  protected readonly canReopen = this.auth.can('core.fiscal_period.reopen');
  protected readonly canYear = this.auth.can('acct.year.close');

  protected readonly periods = loadState<FiscalPeriod[]>();
  protected readonly closings = loadState<YearClosing[]>([]);
  protected readonly years = computed(() => fiscalYears(this.periods.data() ?? []));
  protected readonly busy = signal<string | null>(null);
  protected readonly yearOpen = signal(false);
  protected readonly yearMode = signal<'close' | 'reopen'>('close');
  protected readonly yearName = signal('');
  protected readonly note = signal('');
  private target: string | null = null;

  constructor() {
    this.load();
  }

  protected load(): void {
    this.periods.run(this.api.periods());
    this.closings.run(this.api.yearClosings());
  }

  protected monthsOf(yearId: string): FiscalPeriod[] {
    return (this.periods.data() ?? []).filter((p) => p.fiscal_year_id === yearId).sort((a, b) => a.period_no - b.period_no);
  }

  protected closingOf(yearId: string): YearClosing | undefined {
    return (this.closings.data() ?? []).find((c) => c.fiscal_year_id === yearId && c.status === 'closed');
  }

  protected close(p: FiscalPeriod): void {
    this.run(p.id, this.api.closePeriod(p.id), `Month ${p.period_no} closed`);
  }

  protected reopen(p: FiscalPeriod): void {
    this.run(p.id, this.api.reopenPeriod(p.id), `Month ${p.period_no} reopened`);
  }

  protected askClose(yearId: string, name: string): void {
    this.target = yearId;
    this.yearName.set(name);
    this.yearMode.set('close');
    this.note.set('');
    this.yearOpen.set(true);
  }

  protected askReopen(c: YearClosing): void {
    this.target = c.id;
    this.yearMode.set('reopen');
    this.note.set('');
    this.yearOpen.set(true);
  }

  protected confirmYear(): void {
    if (!this.target) return;
    const src = this.yearMode() === 'close' ? this.api.closeYear(this.target, this.note().trim()) : this.api.reopenYear(this.target, this.note().trim());
    this.run(this.target, src, this.yearMode() === 'close' ? 'Year closed' : 'Year reopened', () => this.yearOpen.set(false));
  }

  private run(id: string, src: Observable<unknown>, done: string, after?: () => void): void {
    this.busy.set(id);
    src.subscribe({
      next: () => {
        this.busy.set(null);
        after?.();
        this.toast.success(done);
        this.load();
      },
      error: (e: unknown) => {
        this.busy.set(null);
        after?.();
        this.toast.problem(toProblem(e));
      },
    });
  }

}
