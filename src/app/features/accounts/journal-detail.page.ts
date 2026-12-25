import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import {
  BadgeComponent,
  ButtonComponent,
  CardComponent,
  DialogComponent,
  ErrorStateComponent,
  FactsComponent,
  FormFieldComponent,
  InputComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SkeletonComponent,
} from '../../shared/ui';
import { dateOnly } from '../../shared/util/dates';
import { formatMoney } from '../../shared/util/decimal';
import { loadState, today } from '../../shared/util/load';
import { docLink } from '../reports/report-links';
import { JournalDetail, LedgerApi, journalSource } from './ledger.api';
import { LINKS } from '../reports/link-style';

/** One journal with its lines. A journal typed by hand can be reversed; the reversal keeps both visible. */
@Component({
  selector: 'erp-journal-detail-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    MoneyPipe,
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    DialogComponent,
    ErrorStateComponent,
    FactsComponent,
    FormFieldComponent,
    InputComponent,
    PageHeaderComponent,
    ProblemNoteComponent,
    SkeletonComponent,
  ],
  template: `
    @if (j.error(); as err) {
      <erp-page-header title="Journal" back="/accounts/journals" backLabel="Journal entries" />
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (!j.data()) {
      <erp-page-header title="Journal" back="/accounts/journals" backLabel="Journal entries" />
      <erp-card><erp-skeleton [lines]="5" height="32px" /></erp-card>
    } @else {
      @let v = j.data()!;
      <erp-page-header [title]="'Journal ' + v.doc_no" [subtitle]="v.memo ?? ''" back="/accounts/journals" backLabel="Journal entries">
        <erp-badge header-badge [tone]="v.reversed_by ? 'danger' : 'neutral'">{{ v.reversed_by ? 'Reversed' : source() }}</erp-badge>
        @if (link(); as l) {
          <a erp-button [routerLink]="l.route" [queryParams]="l.query">Open {{ source().toLowerCase() }}</a>
        }
        @if (reversible()) {
          <button erp-button type="button" (click)="open.set(true)">Reverse</button>
        }
      </erp-page-header>
      <div class="doc-stack">
        <erp-problem-note [problem]="error()" />
        @if (v.reversed_by) {
          <div class="note note-danger"><span>Reversed. <a [routerLink]="['/accounts/journals', v.reversed_by]">Open the reversal</a></span></div>
        }
        @if (v.reverses_journal_id) {
          <div class="note note-info"><span>This reverses <a [routerLink]="['/accounts/journals', v.reverses_journal_id]">an earlier journal</a>.</span></div>
        }
        <erp-card><erp-facts [facts]="facts()" /></erp-card>
        <erp-card title="Lines" [flush]="true">
          <div class="scroll">
            <table class="erp-table">
              <thead>
                <tr><th>Account</th><th>Customer or vendor</th><th>Note</th><th class="num">Debit</th><th class="num">Credit</th></tr>
              </thead>
              <tbody>
                @for (l of v.lines; track l.line_no) {
                  <tr>
                    <td>
                      @if (canLedger) {
                        <a [routerLink]="['/accounts/statements']" [queryParams]="{ tab: 'gl', account: l.account_id }">{{ l.account_name }}</a>
                      } @else {
                        {{ l.account_name }}
                      }
                      <span class="muted code">{{ l.account_code }}</span>
                    </td>
                    <td>{{ l.party_name ?? '' }}</td>
                    <td>{{ l.memo ?? '' }}</td>
                    <td class="num">{{ l.debit === '0' ? '' : (l.debit | money) }}</td>
                    <td class="num">{{ l.credit === '0' ? '' : (l.credit | money) }}</td>
                  </tr>
                }
              </tbody>
              <tfoot>
                <tr><th colspan="3">Total</th><th class="num">{{ v.total | money }}</th><th class="num">{{ v.total | money }}</th></tr>
              </tfoot>
            </table>
          </div>
        </erp-card>
      </div>
    }

    <erp-dialog title="Reverse this journal?" [(visible)]="open">
      <p class="muted">A new journal with every debit and credit swapped is posted. Both stay in the books.</p>
      <erp-form-field label="Date of the reversal" [required]="true">
        <erp-input type="date" [(value)]="date" ariaLabel="Reversal date" />
      </erp-form-field>
      <erp-form-field label="Reason">
        <erp-input [(value)]="memo" ariaLabel="Reason" />
      </erp-form-field>
      <div dialog-footer>
        <button erp-button type="button" (click)="open.set(false)">Go back</button>
        <button erp-button variant="danger" type="button" [disabled]="!date()" [loading]="busy()" (click)="reverse()">Reverse</button>
      </div>
    </erp-dialog>
  `,
  styles: [
    LINKS,
    `
    .code {
      margin-inline-start: 6px;
      font-size: 12px;
    }
    .scroll {
      overflow-x: auto;
    }
    .scroll table {
      min-width: 640px;
    }
    .note a {
      color: inherit;
    }
  `,
  ],
})
export class JournalDetailPage {
  private readonly api = inject(LedgerApi);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);
  private readonly canReverse = this.auth.can('acct.journal.reverse');
  protected readonly canLedger = this.auth.can('reports.acct.view');

  readonly id = input.required<string>();

  protected readonly j = loadState<JournalDetail>();
  protected readonly open = signal(false);
  protected readonly date = signal(today());
  protected readonly memo = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal<ProblemDetails | null>(null);
  protected readonly source = computed(() => (this.j.data() ? journalSource(this.j.data()!) : ''));
  /** The document that posted it, when it has a screen. */
  protected readonly link = computed(() => docLink(this.j.data()?.source_type, this.j.data()?.source_id));
  protected readonly reversible = computed(() => {
    const v = this.j.data();
    return !!v && this.canReverse && v.source_type === 'acct.manual_journal' && (v.kind === 'manual' || v.kind === 'opening') && !v.reversed_by;
  });
  protected readonly facts = computed<[string, string][]>(() => {
    const v = this.j.data();
    if (!v) return [];
    const f: [string, string][] = [
      ['Date', dateOnly(v.doc_date)],
      ['From', this.source()],
      ['Amount', formatMoney(v.total)],
    ];
    f.push(['Posted', `${dateOnly(v.created_at)} ${v.created_at.slice(11, 16)}`]);
    return f;
  });

  constructor() {
    effect(() => {
      this.id();
      this.load();
    });
  }

  protected load(): void {
    this.j.run(this.api.journal(this.id()));
  }

  protected reverse(): void {
    this.busy.set(true);
    this.error.set(null);
    this.api.reverseJournal(this.id(), this.date(), this.memo().trim()).subscribe({
      next: (r) => {
        this.busy.set(false);
        this.open.set(false);
        this.toast.success(`Reversed by ${r.doc_no}`);
        this.load();
      },
      error: (e: unknown) => {
        this.busy.set(false);
        this.open.set(false);
        this.error.set(toProblem(e));
      },
    });
  }
}
