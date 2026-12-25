import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Observable } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import { BadgeComponent, ButtonComponent, CardComponent, DialogComponent, EmptyStateComponent, ErrorStateComponent, FormFieldComponent, IconComponent, InputComponent, PageHeaderComponent, SkeletonComponent } from '../../shared/ui';
import { dateOnly } from '../../shared/util/dates';
import { loadState, today } from '../../shared/util/load';
import { FiscalPeriod, LedgerApi, YearClosing, fiscalYears } from './ledger.api';
import { LINKS } from '../reports/link-style';

/**
 * Accounts → Periods and year end. Closing a month stops postings dated in it (an accountant with the
 * right can still post to a soft-closed month); only the latest closed month can be reopened. Closing the
 * year moves its profit into retained earnings with a closing journal; reopening reverses that journal.
 */
@Component({
  selector: 'erp-periods-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MoneyPipe, BadgeComponent, ButtonComponent, CardComponent, DialogComponent, EmptyStateComponent, ErrorStateComponent, FormFieldComponent, IconComponent, InputComponent, PageHeaderComponent, SkeletonComponent],
  template: `
    <erp-page-header title="Periods and year end" subtitle="Lock finished months and close the financial year" />
    @if (periods.error(); as err) {
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (!periods.data()) {
      <erp-card><erp-skeleton [lines]="6" height="28px" /></erp-card>
    } @else {
      <div class="doc-stack">
        @for (y of years(); track y.id) {
          <erp-card [title]="'Financial year ' + y.name" [subtitle]="y.start + ' to ' + y.end + ' · ' + (y.total - y.open) + ' of ' + y.total + ' months locked'" [flush]="true">
            <span card-actions class="acts">
              @if (closingOf(y.id); as c) {
                <erp-badge tone="success">Closed</erp-badge>
                <a erp-button size="sm" [routerLink]="['/accounts/periods/year-end', c.id]">{{ isLoss(c.net_profit) ? 'Loss' : 'Profit' }} {{ c.net_profit | money }}</a>
              } @else if (canYear) {
                <button erp-button size="sm" type="button" (click)="askClose(y.id, y.name)">Close year</button>
              }
            </span>
            <ol class="months">
              @for (p of monthsOf(y.id); track p.id) {
                <li [class.locked]="p.status !== 'open'" [class.now]="current(p)">
                  <span class="nm"><b>{{ month(p) }}</b><small>{{ current(p) ? 'This month' : p.status === 'open' ? 'Open' : 'Locked' }}</small></span>
                  @if (p.status === 'open' && canClose) {
                    <button erp-button size="sm" variant="ghost" type="button" [loading]="busy() === p.id" [attr.aria-label]="'Lock ' + month(p)" (click)="close(p)">Lock</button>
                  } @else if (p.status !== 'open' && canReopen && p.id === lastLocked(y.id)) {
                    <button erp-button size="sm" variant="ghost" type="button" [loading]="busy() === p.id" [attr.aria-label]="'Reopen ' + month(p)" (click)="reopen(p)">Reopen</button>
                  } @else if (p.status !== 'open') {
                    <erp-icon name="lock" [size]="15" />
                  }
                </li>
              }
            </ol>
          </erp-card>
        } @empty {
          <erp-card><erp-empty-state title="No financial years yet" message="They are made with the company, twelve months each." /></erp-card>
        }
        @if (closings.data()?.length) {
          <erp-card title="Year ends" subtitle="Every close and reopening, with its journals" [flush]="true">
            <ul class="rows">
              @for (c of closings.data(); track c.id) {
                <li>
                  <a [routerLink]="['/accounts/periods/year-end', c.id]">{{ day(c.start_date) }} to {{ day(c.end_date) }}</a>
                  <erp-badge [tone]="c.status === 'closed' ? 'success' : 'neutral'">{{ c.status === 'closed' ? 'Closed' : 'Reopened' }}</erp-badge>
                  <span class="muted end">{{ c.net_profit | money }}</span>
                </li>
              }
            </ul>
          </erp-card>
        }
      </div>
    }

    <erp-dialog [title]="'Close financial year ' + yearName() + '?'" [(visible)]="yearOpen">
      <p class="muted">The year's income and expenses are moved into retained earnings with a closing journal. New postings dated in the year are refused until it is reopened.</p>
      <erp-form-field label="Note"><erp-input [(value)]="note" ariaLabel="Note" /></erp-form-field>
      <div dialog-footer>
        <button erp-button type="button" (click)="yearOpen.set(false)">Go back</button>
        <button erp-button variant="primary" type="button" [loading]="!!busy()" (click)="confirmYear()">Close year</button>
      </div>
    </erp-dialog>
  `,
  styles: [
    LINKS,
    `
    .acts {
      display: inline-flex;
      align-items: center;
      gap: 10px;
    }
    .months {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(210px, 1fr));
      gap: 10px;
      margin: 0;
      padding: 14px 16px;
      list-style: none;
    }
    .months li {
      display: flex;
      align-items: center;
      justify-content: space-between;
      min-height: 50px;
      padding: 6px 8px 6px 12px;
      border: 1px solid var(--border);
      border-radius: var(--r-md);
    }
    .months .locked {
      background: var(--surface-2);
      color: var(--text-muted);
    }
    .months .now {
      border-color: var(--brand-500);
    }
    .nm {
      display: grid;
    }
    .nm b {
      font-weight: 550;
    }
    small {
      font-size: 12px;
      color: var(--text-muted);
    }
    .end {
      margin-inline-start: auto;
      font-variant-numeric: tabular-nums;
    }
  `,
  ],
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

  /** Only the latest locked month can be reopened. */
  protected lastLocked(yearId: string): string | null {
    return this.monthsOf(yearId).filter((p) => p.status !== 'open').at(-1)?.id ?? null;
  }

  protected month(p: FiscalPeriod): string {
    return new Date(`${p.start_date}T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  }

  protected current(p: FiscalPeriod): boolean {
    return p.start_date <= today() && p.end_date >= today();
  }

  protected isLoss(v: string): boolean {
    return v.startsWith('-');
  }

  protected day(s: string | null): string {
    return dateOnly(s);
  }

  protected monthsOf(yearId: string): FiscalPeriod[] {
    return (this.periods.data() ?? []).filter((p) => p.fiscal_year_id === yearId).sort((a, b) => a.period_no - b.period_no);
  }

  protected closingOf(yearId: string): YearClosing | undefined {
    return (this.closings.data() ?? []).find((c) => c.fiscal_year_id === yearId && c.status === 'closed');
  }

  protected close(p: FiscalPeriod): void {
    this.run(p.id, this.api.closePeriod(p.id), `${this.month(p)} locked`);
  }

  protected reopen(p: FiscalPeriod): void {
    this.run(p.id, this.api.reopenPeriod(p.id), `${this.month(p)} reopened`);
  }

  protected askClose(yearId: string, name: string): void {
    this.target = yearId;
    this.yearName.set(name);
    this.note.set('');
    this.yearOpen.set(true);
  }

  protected confirmYear(): void {
    if (!this.target) return;
    this.run(this.target, this.api.closeYear(this.target, this.note().trim()), 'Year closed', () => this.yearOpen.set(false));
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
