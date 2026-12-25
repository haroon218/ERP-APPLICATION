import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ToastService } from '../../core/notify/toast.service';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import { BadgeComponent, ButtonComponent, CardComponent, DialogComponent, ErrorStateComponent, FactsComponent, FormFieldComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent, SkeletonComponent } from '../../shared/ui';
import { dateOnly } from '../../shared/util/dates';
import { dec } from '../../shared/util/decimal';
import { loadState } from '../../shared/util/load';
import { submitState } from '../../shared/util/submit';
import { LedgerApi, YearClosing } from './ledger.api';
import { LINKS } from '../reports/link-style';

/** One year end: the profit it moved to retained earnings, its journals, and reopening the year. */
@Component({
  selector: 'erp-year-closing-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MoneyPipe, BadgeComponent, ButtonComponent, CardComponent, DialogComponent, ErrorStateComponent, FactsComponent, FormFieldComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent, SkeletonComponent],
  template: `
    <erp-page-header [title]="c.data() ? 'Year end ' + day(c.data()!.end_date) : 'Year end'" back="/accounts/periods" backLabel="Periods and year end">
      @if (c.data(); as v) {
        <erp-badge header-badge [tone]="v.status === 'closed' ? 'success' : 'neutral'">{{ v.status === 'closed' ? 'Closed' : 'Reopened' }}</erp-badge>
      }
      @if (c.data()?.status === 'closed' && canYear) {
        <button erp-button type="button" (click)="ask()">Reopen year</button>
      }
    </erp-page-header>
    @if (c.error(); as err) {
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (!c.data()) {
      <erp-card><erp-skeleton [lines]="4" height="28px" /></erp-card>
    } @else {
      @let v = c.data()!;
      <div class="kpis">
        <div [class.good]="!loss()" [class.bad]="loss()"><b>{{ v.net_profit | money }}</b><span>{{ loss() ? 'Loss' : 'Profit' }} moved to retained earnings</span></div>
      </div>
      <div class="doc-stack">
        @if (v.reopen_reason) {
          <div class="note note-info">Reopened: {{ v.reopen_reason }}</div>
        }
        <div class="doc-split">
          <erp-card title="Year end"><erp-facts [facts]="facts()" /></erp-card>
          <erp-card title="In the books" [flush]="true">
            <ul class="rows">
              @if (v.closing_journal_id) {
                <li><a [routerLink]="['/accounts/journals', v.closing_journal_id]">Closing journal</a></li>
              }
              @if (v.reopen_journal_id) {
                <li><a [routerLink]="['/accounts/journals', v.reopen_journal_id]">Reversal of the closing journal</a></li>
              }
              @if (canReports) {
                <li><a [routerLink]="['/accounts/statements']" [queryParams]="{ tab: 'pl', from: day(v.start_date), to: day(v.end_date) }">Profit and loss of the year</a></li>
                <li><a [routerLink]="['/accounts/statements']" [queryParams]="{ tab: 'bs', to: day(v.end_date) }">Balance sheet at year end</a></li>
              }
            </ul>
          </erp-card>
        </div>
      </div>
    }
    <erp-dialog title="Reopen the year?" [(visible)]="open">
      <p class="muted">The closing journal is reversed and the year takes postings again.</p>
      <erp-problem-note [problem]="submit.problem()" />
      <erp-form-field label="Reason" [required]="true"><erp-input [(value)]="reason" ariaLabel="Reason" /></erp-form-field>
      <div dialog-footer>
        <button erp-button type="button" (click)="open.set(false)">Go back</button>
        <button erp-button variant="danger" type="button" [disabled]="!reason().trim()" [loading]="submit.saving()" (click)="reopen()">Reopen year</button>
      </div>
    </erp-dialog>
  `,
  styles: LINKS,
})
export class YearClosingPage {
  private readonly api = inject(LedgerApi);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);
  protected readonly canYear = this.auth.can('acct.year.close');
  protected readonly canReports = this.auth.can('reports.acct.view');
  readonly id = input.required<string>();

  protected readonly c = loadState<YearClosing>();
  protected readonly loss = computed(() => dec(this.c.data()?.net_profit ?? '0').lt(0));
  protected readonly open = signal(false);
  protected readonly reason = signal('');
  protected readonly submit = submitState();
  protected readonly facts = computed<[string, string][]>(() => {
    const v = this.c.data();
    if (!v) return [];
    const f: [string, string][] = [
      ['From', dateOnly(v.start_date)],
      ['To', dateOnly(v.end_date)],
      ['Closed on', dateOnly(v.closed_at)],
    ];
    if (v.memo) f.push(['Note', v.memo]);
    if (v.reopened_at) f.push(['Reopened on', dateOnly(v.reopened_at)]);
    return f;
  });

  constructor() {
    effect(() => {
      this.id();
      untracked(() => this.load());
    });
  }

  protected load(): void {
    this.c.run(this.api.yearClosing(this.id()));
  }

  protected day(s: string | null): string {
    return dateOnly(s);
  }

  protected ask(): void {
    this.reason.set('');
    this.submit.reset();
    this.open.set(true);
  }

  protected reopen(): void {
    this.submit.run(
      () => this.api.reopenYear(this.id(), this.reason().trim()),
      () => {
        this.open.set(false);
        this.toast.success('Year reopened');
        this.load();
      },
    );
  }
}
