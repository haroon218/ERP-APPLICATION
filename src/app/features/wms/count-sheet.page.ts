import { ChangeDetectionStrategy, Component, computed, effect, inject, input, linkedSignal, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { QtyPipe } from '../../shared/pipes/format.pipes';
import {
  BadgeComponent,
  ButtonComponent,
  CardComponent,
  DecimalInputComponent,
  DialogComponent,
  EmptyStateComponent,
  ErrorStateComponent,
  FactsComponent,
  FormFieldComponent,
  InputComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SkeletonComponent,
} from '../../shared/ui';
import { dec, formatMoney, formatQty, sub, toFixed } from '../../shared/util/decimal';
import { trimZeros } from '../../shared/util/doc-lines';
import { loadState, today } from '../../shared/util/load';
import { statusLabel, statusTone } from '../../shared/util/status';
import { CountPosting, CountSheetLine, WmsApi } from './wms.api';

/** Counted − system for a sheet line; empty when either is unknown (blind or not counted). */
export function countVariance(l: Pick<CountSheetLine, 'system_qty' | 'counted_qty'>): string {
  if (l.system_qty === null || l.counted_qty === null || l.system_qty === undefined || l.counted_qty === undefined) return '';
  return trimZeros(toFixed(sub(l.counted_qty, l.system_qty), 6));
}

type CountAction = 'start' | 'post' | 'cancel';

/** One count sheet: enter what was found on each shelf, then post the differences. */
@Component({
  selector: 'erp-wms-count-sheet-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    QtyPipe,
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    DecimalInputComponent,
    DialogComponent,
    EmptyStateComponent,
    ErrorStateComponent,
    FactsComponent,
    FormFieldComponent,
    InputComponent,
    PageHeaderComponent,
    ProblemNoteComponent,
    SkeletonComponent,
  ],
  template: `
    <erp-page-header [title]="'Count ' + (doc_no() || '')" [subtitle]="status() ? statusText() : 'Count sheet'">
      <a erp-button routerLink="/warehouse/counts">All counts</a>
      @if (canEdit && status() === 'draft') {
        <button erp-button type="button" [loading]="busy() === 'start'" (click)="act('start')">Start counting</button>
      }
      @if (canCancel && status() !== 'posted' && status() !== 'cancelled') {
        <button erp-button variant="danger" type="button" [loading]="busy() === 'cancel'" (click)="ask('cancel')">Cancel count</button>
      }
      @if (canPost && status() !== 'posted' && status() !== 'cancelled') {
        <button erp-button variant="primary" type="button" [loading]="busy() === 'post'" (click)="ask('post')">Post differences</button>
      }
    </erp-page-header>

    <div class="doc-stack">
      <erp-problem-note [problem]="actionError()" />
      @if (posting(); as p) {
        <erp-card title="Posted">
          <erp-facts [facts]="postFacts(p)" />
        </erp-card>
      }
      <erp-card [flush]="true">
        @if (sheet.error(); as err) {
          <erp-error-state [problem]="err" (retry)="load()" />
        } @else if (sheet.loading() && !sheet.data()) {
          <div class="pad"><erp-skeleton [lines]="6" height="24px" /></div>
        } @else if (!rows().length) {
          <erp-empty-state icon="📋" title="Nothing on this sheet" message="The selection had no stock to count." />
        } @else {
          <p class="pad muted">{{ counted() }} of {{ rows().length }} lines counted.</p>
          <table class="erp-table">
            <thead>
              <tr><th>Bin</th><th>Item</th><th>Lot</th><th class="num">System</th><th class="num">Counted</th><th class="num">Difference</th><th></th><th></th></tr>
            </thead>
            <tbody>
              @for (r of rows(); track r.line.line_id; let i = $index) {
                <tr>
                  <td>{{ r.line.bin_code || '—' }}</td>
                  <td>{{ r.line.item_name }} <span class="muted">{{ r.line.item_code }}</span></td>
                  <td>{{ r.line.lot_no }}</td>
                  <td class="num">{{ r.line.system_qty === null ? 'Blind' : (r.line.system_qty | qty) }}</td>
                  <td class="num">
                    @if (canEdit && status() !== 'posted' && status() !== 'cancelled') {
                      <erp-decimal-input [compact]="true" [precision]="6" [value]="r.qty" (valueChange)="setQty(i, $event)" (enter)="save(i)" [ariaLabel]="'Counted ' + r.line.item_name" />
                    } @else {
                      {{ r.line.counted_qty | qty }}
                    }
                  </td>
                  <td class="num">{{ variance(r.line) }}</td>
                  <td><erp-badge [tone]="tone(r.line.status)">{{ label(r.line.status) }}</erp-badge></td>
                  <td>
                    @if (canEdit && r.qty !== '' && status() !== 'posted' && status() !== 'cancelled') {
                      <button erp-button size="sm" type="button" [loading]="saving() === r.line.line_id" (click)="save(i)">Save</button>
                    }
                  </td>
                </tr>
              }
            </tbody>
          </table>
        }
      </erp-card>
    </div>

    <erp-dialog [title]="confirm() === 'post' ? 'Post the differences?' : 'Cancel this count?'" [(visible)]="confirmOpen">
      @if (confirm() === 'post') {
        <p>Stock is adjusted to what was counted and gains and losses are booked. Lines not counted keep their stock.</p>
        <erp-form-field label="Post on">
          <erp-input type="date" [(value)]="postDate" ariaLabel="Post date" />
        </erp-form-field>
      } @else {
        <p>Nothing is posted and frozen bins are released.</p>
      }
      <div dialog-footer>
        <button erp-button type="button" (click)="confirmOpen.set(false)">Go back</button>
        <button erp-button [variant]="confirm() === 'cancel' ? 'danger' : 'primary'" type="button" (click)="act(confirm()!)">{{ confirm() === 'post' ? 'Post' : 'Cancel count' }}</button>
      </div>
    </erp-dialog>
  `,
  styles: `
    .pad {
      padding: var(--sp-3) var(--sp-4);
      margin: 0;
    }
  `,
})
export class WmsCountSheetPage {
  private readonly api = inject(WmsApi);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);

  readonly id = input.required<string>();
  /** The list passes the number and status along: the API has no GET for one count. */
  readonly doc_no = input<string>('');
  readonly status_in = input<string>('', { alias: 'status' });

  protected readonly canEdit = this.auth.can('wms.count.edit');
  protected readonly canPost = this.auth.can('wms.count.approve_variance');
  protected readonly canCancel = this.auth.can('wms.count.cancel');
  protected readonly label = statusLabel;
  protected readonly tone = statusTone;
  protected readonly variance = countVariance;

  protected readonly status = linkedSignal(() => this.status_in());
  protected readonly statusText = computed(() => statusLabel(this.status()));
  protected readonly sheet = loadState<CountSheetLine[]>();
  protected readonly rows = signal<{ line: CountSheetLine; qty: string }[]>([]);
  protected readonly counted = computed(() => this.rows().filter((r) => r.line.counted_qty !== null && r.line.counted_qty !== undefined).length);
  protected readonly saving = signal<string | null>(null);
  protected readonly busy = signal<CountAction | null>(null);
  protected readonly actionError = signal<ProblemDetails | null>(null);
  protected readonly confirm = signal<CountAction | null>(null);
  protected readonly confirmOpen = signal(false);
  protected readonly postDate = signal(today());
  protected readonly posting = signal<CountPosting | null>(null);

  constructor() {
    effect(() => {
      this.id();
      this.load();
    });
  }

  protected load(): void {
    this.sheet.run(this.api.sheet(this.id()), (lines) =>
      this.rows.set(lines.map((line) => ({ line, qty: line.counted_qty !== null && line.counted_qty !== undefined ? trimZeros(toFixed(line.counted_qty, 6)) : '' }))),
    );
  }

  protected setQty(i: number, qty: string): void {
    this.rows.update((rows) => rows.map((r, j) => (j === i ? { ...r, qty } : r)));
  }

  protected save(i: number): void {
    const r = this.rows()[i];
    if (!r || r.qty === '' || dec(r.qty).lt(0)) return;
    this.saving.set(r.line.line_id);
    this.actionError.set(null);
    this.api.enterCount(this.id(), r.line.line_id, r.qty).subscribe({
      next: (res) => {
        this.saving.set(null);
        if (this.status() === 'draft') this.status.set('counting');
        this.rows.update((rows) => rows.map((x, j) => (j === i ? { ...x, line: { ...x.line, counted_qty: x.qty, status: res.status } } : x)));
      },
      error: (e: unknown) => {
        this.saving.set(null);
        this.actionError.set(toProblem(e));
      },
    });
  }

  protected ask(a: CountAction): void {
    this.confirm.set(a);
    this.confirmOpen.set(true);
  }

  protected act(a: CountAction): void {
    this.confirmOpen.set(false);
    this.busy.set(a);
    this.actionError.set(null);
    const done = (status: string, msg: string): void => {
      this.busy.set(null);
      this.status.set(status);
      this.toast.success(msg);
      this.load();
    };
    const fail = (e: unknown): void => {
      this.busy.set(null);
      this.actionError.set(toProblem(e));
    };
    if (a === 'start') this.api.startCount(this.id()).subscribe({ next: () => done('counting', 'Counting started'), error: fail });
    if (a === 'cancel') this.api.cancelCount(this.id()).subscribe({ next: () => done('cancelled', 'Count cancelled'), error: fail });
    if (a === 'post') {
      this.api.postCount(this.id(), this.postDate()).subscribe({
        next: (p) => {
          this.posting.set(p);
          done('posted', `Count posted: ${p.adjusted} line(s) adjusted`);
        },
        error: fail,
      });
    }
  }

  protected postFacts(p: CountPosting): [string, string][] {
    return [
      ['Lines adjusted', String(p.adjusted)],
      ['Found extra', `${formatQty(p.gain_qty)} · ${formatMoney(p.gain_value)}`],
      ['Missing', `${formatQty(p.loss_qty)} · ${formatMoney(p.loss_value)}`],
    ];
  }
}
