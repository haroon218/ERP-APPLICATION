import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ToastService } from '../../core/notify/toast.service';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import { ButtonComponent, CardComponent, DialogComponent, EmptyStateComponent, ErrorStateComponent, FormFieldComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent, SkeletonComponent } from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { formatMoney } from '../../shared/util/decimal';
import { listState, loadState, today } from '../../shared/util/load';
import { submitState } from '../../shared/util/submit';
import { LINKS } from '../reports/link-style';
import { AssetsApi, DepreciationLine, DepreciationPreview, DepreciationRun, monthText, nextMonth } from './assets.api';

/** Months a line covers: "3 months, from November 2026" when an asset catches up, else nothing. */
export const catchUp = (l: DepreciationLine): string => (l.months > 1 ? `${l.months} months, from ${monthText(l.from_month)}` : '');

/** Accounts → Depreciation: see what a month takes off every asset, post it as one journal, or undo the latest month. */
@Component({
  selector: 'erp-depreciation-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MoneyPipe, ButtonComponent, CardComponent, DialogComponent, EmptyStateComponent, ErrorStateComponent, FormFieldComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent, SkeletonComponent, DataGridComponent],
  template: `
    <erp-page-header title="Depreciation" subtitle="Take a month of wear off every asset, in one journal" />
    <div class="doc-stack">
      <erp-problem-note [problem]="submit.problem()" />
      <erp-card [flush]="true">
        <div class="toolbar">
          <erp-input type="month" [(value)]="month" ariaLabel="Month" />
          @if (preview.data(); as p) {
            <span class="muted">{{ p.last_month ? 'Posted up to ' + monthText(p.last_month) : 'Nothing posted yet' }}</span>
          }
          @if (canPost && lines().length) {
            <button erp-button class="end" variant="primary" type="button" [disabled]="preview.data()!.locked || preview.loading()" [loading]="submit.saving()" (click)="post()">Post {{ preview.data()!.total | money }}</button>
          }
        </div>
        @if (preview.error(); as err) {
          <erp-error-state [problem]="err" (retry)="reload()" />
        } @else if (!preview.data()) {
          <div class="pad"><erp-skeleton [lines]="5" height="26px" /></div>
        } @else {
          @if (preview.data()!.locked) {
            <div class="note note-warning flat">{{ monthText(preview.data()!.month) }} is locked in Periods and year end, so nothing can be posted in it.</div>
          }
          @if (!lines().length) {
            <erp-empty-state [title]="'Nothing to depreciate for ' + monthText(preview.data()!.month)" message="Every asset in use is already charged for this month, or is fully depreciated." />
          } @else {
            <div class="scroll">
              <table class="erp-table" aria-label="What this month charges">
                <thead>
                  <tr><th>Asset</th><th>Category</th><th class="num">Cost</th><th class="num">Taken off before</th><th class="num">This time</th><th class="num">Left after</th></tr>
                </thead>
                <tbody>
                  @for (l of lines(); track l.asset_id) {
                    <tr>
                      <td><a [routerLink]="['/accounts/assets', l.asset_id]">{{ l.name }}</a> <span class="muted code">{{ l.code }}</span>
                        @if (catchUp(l); as c) {
                          <div class="muted small" dir="auto">{{ c }}</div>
                        }
                      </td>
                      <td>{{ l.category_name }}</td>
                      <td class="num">{{ l.cost | money }}</td>
                      <td class="num">{{ l.accumulated_before | money }}</td>
                      <td class="num"><b>{{ l.amount | money }}</b></td>
                      <td class="num">{{ l.book_value | money }}</td>
                    </tr>
                  }
                </tbody>
                <tfoot>
                  <tr><th colspan="4">Goes into the books on {{ preview.data()!.post_on }}</th><th class="num">{{ preview.data()!.total | money }}</th><th></th></tr>
                </tfoot>
              </table>
            </div>
          }
        }
      </erp-card>
      <erp-card title="Runs posted" [flush]="true">
        <erp-data-grid [columns]="columns" [rows]="runs.rows()" [loading]="runs.loading()" [error]="runs.error()" [hasMore]="runs.hasMore()" scrollHeight="420px" emptyTitle="No depreciation posted yet" emptyMessage="Choose a month above and post it." (loadMore)="runs.more()" (retry)="runs.reload()" (rowClick)="open($event)" />
      </erp-card>
    </div>

    <erp-dialog [title]="run() ? run()!.doc_no + ' · ' + monthText(run()!.month) : ''" [(visible)]="runOpen" [side]="true" width="520px">
      @if (run(); as r) {
        <div class="doc-stack">
          @if (r.status === 'undone') {
            <div class="note note-danger">Undone{{ r.undo_reason ? ': ' + r.undo_reason : '' }}.</div>
          }
          <ul class="rows">
            <li><span class="muted">Posted on</span><b>{{ r.posted_on }}</b></li>
            <li><span class="muted">Depreciation</span><b>{{ r.amount | money }}</b></li>
            @if (canJournal) {
              <li><a [routerLink]="['/accounts/journals', r.journal_id]">Journal of this run</a></li>
              @if (r.reversal_journal_id) {
                <li><a [routerLink]="['/accounts/journals', r.reversal_journal_id]">Reversal journal</a></li>
              }
            }
          </ul>
          @if (detail.error(); as err) {
            <erp-problem-note [problem]="err" />
          } @else if (!detail.data()) {
            <erp-skeleton [lines]="3" height="24px" />
          } @else {
            <div class="scroll">
              <table class="erp-table">
                <thead><tr><th>Asset</th><th class="num">Charged</th><th class="num">Left after</th></tr></thead>
                <tbody>
                  @for (l of detail.data()!.lines; track l.asset_id) {
                    <tr>
                      <td><a [routerLink]="['/accounts/assets', l.asset_id]">{{ l.name }}</a> <span class="muted code">{{ l.code }}</span></td>
                      <td class="num">{{ l.amount | money }}</td>
                      <td class="num">{{ l.book_value | money }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }
          @if (undoing()) {
            <erp-problem-note [problem]="undo.problem()" />
            <erp-form-field label="Why undo it" [required]="true" hint="The journal is reversed, and the month can be posted again."><erp-input [(value)]="reason" ariaLabel="Reason" /></erp-form-field>
          }
        </div>
      }
      <div dialog-footer>
        <button erp-button type="button" (click)="runOpen.set(false)">Close</button>
        @if (canUndo && run()?.can_undo) {
          @if (undoing()) {
            <button erp-button variant="danger" type="button" [disabled]="!reason().trim()" [loading]="undo.saving()" (click)="undoRun()">Undo {{ monthText(run()!.month) }}</button>
          } @else {
            <button erp-button type="button" (click)="undoing.set(true)">Undo this run</button>
          }
        }
      </div>
    </erp-dialog>
  `,
  styles: [
    LINKS,
    `
    .scroll {
      overflow-x: auto;
    }
    .pad {
      padding: 18px;
    }
    .flat {
      margin: 14px;
    }
    .code {
      white-space: nowrap;
    }
    .small {
      font-size: 12px;
    }
  `,
  ],
})
export class DepreciationPage {
  private readonly api = inject(AssetsApi);
  private readonly auth = inject(AuthStore);
  private readonly ctx = inject(ContextStore);
  private readonly toast = inject(ToastService);
  protected readonly canPost = this.auth.can('acct.fixed_asset.post');
  protected readonly canUndo = this.auth.can('acct.fixed_asset.cancel');
  protected readonly canJournal = this.auth.can('acct.journal.view');
  protected readonly monthText = monthText;
  protected readonly catchUp = catchUp;

  protected readonly month = signal(today().slice(0, 7));
  protected readonly preview = loadState<DepreciationPreview>();
  protected readonly lines = computed(() => this.preview.data()?.lines ?? []);
  protected readonly submit = submitState();
  protected readonly runs = listState<DepreciationRun>((cursor) => this.api.runs(cursor));

  protected readonly runOpen = signal(false);
  protected readonly run = signal<DepreciationRun | null>(null);
  protected readonly detail = loadState<DepreciationRun>();
  protected readonly undoing = signal(false);
  protected readonly reason = signal('');
  protected readonly undo = submitState();

  protected readonly columns: GridColumn<DepreciationRun>[] = [
    { field: 'doc_no', header: 'Run', width: '130px' },
    { field: 'month', header: 'Month', format: (r) => monthText(r.month) },
    { field: 'asset_count', header: 'Assets', type: 'qty', width: '100px' },
    { field: 'amount', header: 'Depreciation', type: 'money', width: '150px' },
    { field: 'status', header: 'Status', type: 'badge', width: '120px', format: (r) => (r.status === 'posted' ? 'Posted' : 'Undone'), tone: (r) => (r.status === 'posted' ? 'success' : 'danger') },
  ];

  constructor() {
    effect(() => {
      this.ctx.companyId();
      const month = this.month();
      if (month) untracked(() => this.loadPreview());
    });
    effect(() => {
      this.ctx.companyId();
      this.runs.reload();
    });
  }

  private loadPreview(): void {
    this.preview.run(this.api.preview(this.month()));
  }
  protected reload(): void {
    this.loadPreview();
    this.runs.reload();
  }

  protected post(): void {
    const month = this.month();
    this.submit.run(
      (key) => this.api.postRun(month, key),
      (r) => {
        this.toast.success(`${monthText(r.month)} posted`, `${r.doc_no}: ${formatMoney(r.amount)} on ${r.asset_count} ${r.asset_count === 1 ? 'asset' : 'assets'}`);
        // On to the next month while catching up, but never into the future.
        const next = nextMonth(month);
        if (next <= today().slice(0, 7)) this.month.set(next);
        else this.loadPreview();
        this.runs.reload();
      },
    );
  }

  protected open(r: DepreciationRun): void {
    this.run.set(r);
    this.undoing.set(false);
    this.reason.set('');
    this.undo.reset();
    this.detail.set(null);
    this.detail.run(this.api.run(r.id));
    this.runOpen.set(true);
  }

  protected undoRun(): void {
    this.undo.run(
      () => this.api.undoRun(this.run()!.id, this.reason().trim()),
      (r) => {
        this.runOpen.set(false);
        this.toast.success(`${monthText(r.month)} undone`);
        this.reload();
      },
    );
  }
}
