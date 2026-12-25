import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { newIdempotencyKey } from '../../core/http/interceptors';
import { ToastService } from '../../core/notify/toast.service';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import { PAYMENT_METHODS, PaymentMethod } from '../../shared/data/lookup.api';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import { ButtonComponent, CardComponent, DecimalInputComponent, DialogComponent, FormFieldComponent, IconComponent, InputComponent, PageHeaderComponent, SelectComponent } from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { dec, formatMoney, sum, toFixed } from '../../shared/util/decimal';
import { today } from '../../shared/util/load';
import { ApprovalApi, OutNote, SettleRow, keptValue, outNotes, overdue, settleBody, settleProblem, settleRows, stillOut } from './approval.api';
import { CREDIT_BLOCK_CODES } from './sales.api';

/** The note being settled. */
interface Settling {
  note: OutNote;
  rows: SettleRow[];
}

/**
 * On Approval (Scenario 6): a customer takes goods home to decide. The goods stay the company's stock
 * ("on approval") and nothing is owed. Settling sells what was kept on credit and puts the rest back.
 */
@Component({
  selector: 'erp-approval-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MoneyPipe, ButtonComponent, CardComponent, DecimalInputComponent, DialogComponent, FormFieldComponent, IconComponent, InputComponent, PageHeaderComponent, SelectComponent, DataGridComponent],
  template: `
    <erp-page-header title="On approval" subtitle="Goods customers took home to decide. Nothing is owed until they keep something.">
      @if (canPost()) {
        <a erp-button variant="primary" routerLink="/sales/approval/new"><erp-icon name="plus" [size]="16" />Give on approval <kbd>Alt N</kbd></a>
      }
    </erp-page-header>
    <div class="kpis">
      <div><b>{{ out().length }}</b><span>With customers</span></div>
      <div><b>{{ outTotal() | money }}</b><span>Worth at sale price</span></div>
      <div [class.bad]="lateCount() > 0"><b>{{ lateCount() }}</b><span>Past the return date</span></div>
    </div>
    <erp-card [flush]="true">
      <div class="toolbar">
        <erp-input class="search" type="search" [(value)]="query" placeholder="Customer, item or number" ariaLabel="Search" />
        <div class="end seg" role="group" aria-label="Show">
          <button type="button" [attr.aria-pressed]="!lateOnly()" (click)="lateOnly.set(false)">All</button>
          <button type="button" [attr.aria-pressed]="lateOnly()" (click)="lateOnly.set(true)">Late</button>
        </div>
      </div>
      <erp-data-grid
        [columns]="columns"
        [rows]="shown()"
        [loading]="outLoading()"
        [error]="outError()"
        dataKey="noteId"
        scrollHeight="calc(100vh - 380px)"
        emptyTitle="Nothing is out on approval"
        emptyMessage="Goods you give show here until the customer keeps or returns them."
        (retry)="loadOut()"
        (rowClick)="open($event)"
      >
        @if (canPost()) {<a grid-empty-action erp-button variant="primary" routerLink="/sales/approval/new">Give on approval</a>}
      </erp-data-grid>
    </erp-card>

    <erp-dialog [title]="(settling()?.note?.docNo ?? '') + ', ' + (settling()?.note?.customer ?? '')" [side]="true" width="640px" [visible]="!!settling()" (visibleChange)="$event || settling.set(null)">
      @if (settling(); as s) {
        <div class="doc-stack">
          @if (settleError(); as p) {
            <div class="note note-danger" role="alert">
              <strong>{{ p.title }}</strong>
              @if (p.detail) {<span>{{ p.detail }}</span>}
              @if (canOverride() && creditBlocked()) {
                <button erp-button size="sm" type="button" (click)="settle(true)">Settle anyway</button>
              }
            </div>
          }
          <p class="muted lead">Say what the customer kept and what came back. What they keep becomes a credit invoice; the rest goes back into stock.</p>
          @if (canPost()) {
            <div class="quick">
              <button erp-button size="sm" type="button" (click)="fillAll('returned')">All came back</button>
              <button erp-button size="sm" type="button" (click)="fillAll('kept')">Kept everything</button>
            </div>
          }
          <div class="scroll">
            <table class="erp-table" aria-label="Goods with the customer">
              <thead>
                <tr><th>Item</th><th class="num">Has</th><th class="num w">Kept</th><th class="num w">Returned</th><th class="num">Still out</th><th class="num">Kept value</th></tr>
              </thead>
              <tbody>
                @for (r of s.rows; track r.lineId; let i = $index) {
                  <tr>
                    <td>{{ r.name }}<div class="muted">{{ r.price | money }}</div></td>
                    <td class="num">{{ r.out }}</td>
                    <td class="num"><erp-decimal-input [value]="r.kept" (valueChange)="setSettle(i, { kept: $event })" [precision]="6" [compact]="true" [disabled]="!canPost()" [ariaLabel]="'Kept ' + r.name" /></td>
                    <td class="num"><erp-decimal-input [value]="r.returned" (valueChange)="setSettle(i, { returned: $event })" [precision]="6" [compact]="true" [disabled]="!canPost()" [ariaLabel]="'Returned ' + r.name" /></td>
                    <td class="num" [class.bad]="isOver(r)">{{ still(r) }}</td>
                    <td class="num">{{ rowKept(r) | money }}</td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
          @if (settleMsg()) {<p class="line-error" role="alert">{{ settleMsg() }}</p>}
          @if (canPost()) {
            <div class="doc-head">
              <erp-form-field label="Date"><erp-input type="date" [(value)]="settleDate" ariaLabel="Settle date" /></erp-form-field>
              @if (keptAny()) {
                <erp-form-field label="Paid now"><erp-decimal-input [(value)]="paid" [precision]="2" ariaLabel="Paid now" /></erp-form-field>
                <erp-form-field label="Paid by"><erp-select [options]="methods" [(value)]="method" ariaLabel="Paid by" /></erp-form-field>
              }
            </div>
            <dl class="totals">
              <dt>Kept</dt>
              <dd>{{ kept() | money }}</dd>
              <dt class="grand">Goes on their account</dt>
              <dd class="grand">{{ onAccount() | money }}</dd>
            </dl>
          }
        </div>
      }
      <div dialog-footer class="actions">
        <button erp-button type="button" (click)="settling.set(null)">Close</button>
        @if (canPost()) {<button erp-button variant="primary" type="button" [loading]="settleSaving()" (click)="settle()">Settle</button>}
      </div>
    </erp-dialog>
  `,
  styles: `
    .lead,
    .line-error {
      margin: 0;
    }
    .line-error,
    .bad {
      color: var(--danger);
    }
    .line-error {
      font-size: 13px;
    }
    .w {
      width: 100px;
    }
    .scroll {
      overflow-x: auto;
    }
    @media (max-width: 720px) { .scroll > table { min-width: 620px; } }
    .quick,
    .actions {
      display: flex;
      flex-wrap: wrap;
      gap: var(--sp-2);
    }
    .actions {
      justify-content: flex-end;
    }
  `,
})
export class ApprovalPage {
  private readonly api = inject(ApprovalApi);
  private readonly router = inject(Router);
  private readonly auth = inject(AuthStore);
  private readonly ctx = inject(ContextStore);
  private readonly toast = inject(ToastService);

  protected readonly methods = PAYMENT_METHODS;
  protected readonly canPost = computed(() => this.auth.can('sales.approval_note.post'));
  protected readonly canOverride = computed(() => this.auth.can('sales.credit.override_limit'));

  protected readonly out = signal<OutNote[]>([]);
  protected readonly outLoading = signal(false);
  protected readonly outError = signal<ProblemDetails | null>(null);

  protected readonly settling = signal<Settling | null>(null);
  protected readonly opening = signal<string | null>(null);
  protected readonly settleDate = signal(today());
  protected readonly paid = signal('');
  protected readonly method = signal<PaymentMethod | null>('cash');
  protected readonly settleSaving = signal(false);
  protected readonly settleError = signal<ProblemDetails | null>(null);
  protected readonly settleMsg = signal('');
  private settleKey = newIdempotencyKey();

  protected readonly outTotal = computed(() => toFixed(sum(this.out().map((n) => n.value)), 2));
  protected readonly kept = computed(() => keptValue(this.settling()?.rows ?? []));
  protected readonly keptAny = computed(() => dec(this.kept()).gt(0));
  protected readonly onAccount = computed(() => {
    const k = dec(this.kept());
    const p = this.paid() ? dec(this.paid()) : dec(0);
    return toFixed(p.gt(k) ? 0 : k.minus(p), 2);
  });
  protected readonly creditBlocked = computed(() => CREDIT_BLOCK_CODES.includes(this.settleError()?.code ?? ''));

  protected readonly query = signal('');
  protected readonly lateOnly = signal(false);
  protected readonly lateCount = computed(() => this.out().filter((n) => overdue(n.returnBy, today())).length);
  protected readonly shown = computed(() => {
    const q = this.query().trim().toLowerCase();
    return this.out().filter((n) => (!this.lateOnly() || overdue(n.returnBy, today())) && (!q || [n.customer, n.docNo, ...n.items.map((i) => i.name)].some((t) => t.toLowerCase().includes(q))));
  });
  protected readonly columns: GridColumn<OutNote>[] = [
    { field: 'customer', header: 'Customer' },
    { field: 'docNo', header: 'No.', width: '130px' },
    { field: 'docDate', header: 'Given', type: 'date', width: '120px' },
    { field: 'returnBy', header: 'Return by', type: 'date', width: '120px' },
    { field: 'items', header: 'Items', format: (n) => n.items.map((i) => `${i.qty} × ${i.name}`).join(', ') },
    { field: 'value', header: 'Value', type: 'money', width: '130px' },
    { field: 'late', header: 'Status', type: 'badge', width: '110px', format: (n) => (overdue(n.returnBy, today()) ? 'Late' : 'Deciding'), tone: (n) => (overdue(n.returnBy, today()) ? 'danger' : 'info') },
  ];

  constructor() {
    inject(ShortcutService).registerFor(inject(DestroyRef), [
      { combo: 'alt+n', description: 'Give on approval', handler: () => void (this.canPost() && this.router.navigateByUrl('/sales/approval/new')) },
    ]);
    effect(() => {
      this.ctx.companyId();
      untracked(() => this.loadOut());
    });
  }

  protected loadOut(): void {
    this.outLoading.set(true);
    this.outError.set(null);
    this.api.outstanding().subscribe({
      next: (rows) => {
        this.out.set(outNotes(rows));
        this.outLoading.set(false);
      },
      error: (e: unknown) => {
        this.outError.set(toProblem(e));
        this.outLoading.set(false);
      },
    });
  }

  /** Loads the note's lines (ids and per-lot quantities) for the settle panel. */
  protected open(n: OutNote): void {
    this.opening.set(n.noteId);
    this.api.get(n.noteId).subscribe({
      next: (note) => {
        this.opening.set(null);
        const names = Object.fromEntries(n.items.map((i) => [i.itemId, i.name]));
        this.settling.set({ note: n, rows: settleRows(note, names) });
        this.settleKey = newIdempotencyKey();
        this.settleDate.set(today());
        this.paid.set('');
        this.settleError.set(null);
        this.settleMsg.set('');
      },
      error: (e: unknown) => {
        this.opening.set(null);
        this.toast.error('Could not open the note', toProblem(e).title);
      },
    });
  }

  protected setSettle(i: number, patch: Partial<SettleRow>): void {
    this.settling.update((s) => (s ? { ...s, rows: s.rows.map((r, j) => (j === i ? { ...r, ...patch } : r)) } : s));
    this.settleMsg.set('');
  }

  /** Everything still out was kept, or everything came back. */
  protected fillAll(side: 'kept' | 'returned'): void {
    this.settling.update((s) => (s ? { ...s, rows: s.rows.map((r) => ({ ...r, kept: side === 'kept' ? r.out : '', returned: side === 'returned' ? r.out : '' })) } : s));
  }

  protected still(r: SettleRow): string {
    return stillOut(r);
  }

  protected isOver(r: SettleRow): boolean {
    return dec(stillOut(r)).lt(0);
  }

  protected rowKept(r: SettleRow): string {
    return r.kept ? dec(r.kept).times(r.price).toFixed(2) : '0';
  }

  protected settle(override = false): void {
    const s = this.settling();
    if (!s || this.settleSaving()) return;
    const problem = settleProblem(s.rows);
    this.settleMsg.set(problem);
    this.settleError.set(null);
    if (problem) return;
    const body = settleBody(this.settleDate(), s.rows, this.paid(), this.method(), override);
    this.settleSaving.set(true);
    this.api.settle(s.note.noteId, body, this.settleKey).subscribe({
      next: (note) => {
        this.settleSaving.set(false);
        const inv = note.invoice;
        const left = note.status === 'closed' ? 'Note closed.' : 'The rest is still out.';
        if (inv) {
          const owed = dec(inv.total).minus(inv.paid_amount);
          this.toast.success(`${s.note.docNo} settled`, `Invoice ${inv.doc_no} for ${formatMoney(inv.total)}${owed.gt(0) ? `, ${formatMoney(owed)} on ${s.note.customer}'s account` : ', paid'}. ${left}`);
        } else {
          this.toast.success(`${s.note.docNo} settled`, `Everything returned is back in stock. ${left}`);
        }
        this.settling.set(null);
        this.loadOut();
      },
      error: (e: unknown) => {
        const p = toProblem(e);
        if (p.status >= 400 && p.status < 500) this.settleKey = newIdempotencyKey();
        this.settleSaving.set(false);
        this.settleError.set(p);
      },
    });
  }
}
