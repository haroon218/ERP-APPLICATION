import { ChangeDetectionStrategy, Component, computed, effect, inject, input, model, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { PrintService } from '../../shared/data/print.service';
import { DayPipe, MoneyPipe } from '../../shared/pipes/format.pipes';
import { ButtonComponent, EmptyStateComponent, ErrorStateComponent, InputComponent, SkeletonComponent } from '../../shared/ui';
import { dec, sum, toFixed } from '../../shared/util/decimal';
import { today } from '../../shared/util/load';
import { LedgerRow, LedgerSide, PartiesApi } from './parties.api';

/** The screen of the document behind a ledger row or an open bill, or null when it has none. */
export function docLink(type: string, id: string): string[] | null {
  switch (type) {
    case 'sales.invoice':
      return ['/sales/invoices', id];
    case 'sales.loan':
      return ['/credit/loans', id];
    case 'purchase.vendor_bill':
      return ['/purchase/bills', id];
    default:
      return null;
  }
}

/** Statement of a party for a period: every document with the running balance, printable. */
@Component({
  selector: 'erp-party-ledger',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, DayPipe, MoneyPipe, ButtonComponent, EmptyStateComponent, ErrorStateComponent, InputComponent, SkeletonComponent],
  template: `
    <div class="toolbar">
      <label class="date"><span>From</span><erp-input type="date" [(value)]="from" ariaLabel="From date" /></label>
      <label class="date"><span>To</span><erp-input type="date" [(value)]="to" ariaLabel="To date" /></label>
      @if (sides().length > 1) {
        <div class="seg" role="group" aria-label="Which account">
          @for (s of sides(); track s) {
            <button type="button" [attr.aria-pressed]="side() === s" (click)="side.set(s)">{{ sideLabel(s) }}</button>
          }
        </div>
      }
      @if (canPrint()) {
        <button class="end" erp-button type="button" [loading]="print.busy()" (click)="printStatement()">Print statement</button>
        <button erp-button type="button" [disabled]="print.busy()" (click)="shareStatement()">WhatsApp</button>
      }
    </div>
    @if (error(); as err) {
      <erp-error-state [problem]="err" (retry)="load(null)" />
    } @else if (loading() && !rows().length) {
      <div class="pad"><erp-skeleton [lines]="6" height="22px" /></div>
    } @else if (!rows().length) {
      <erp-empty-state title="No entries in this period" [message]="'Balance ' + (opening() | money) + '. Invoices, bills and payments appear here with the balance after each one.'" />
    } @else {
      <div class="scroll">
        <table class="erp-table" aria-label="Statement">
          <thead>
            <tr>
              <th>Date</th>
              <th>Document</th>
              <th>Details</th>
              <th class="num">{{ plusLabel() }}</th>
              <th class="num">{{ minusLabel() }}</th>
              <th class="num">Balance</th>
            </tr>
          </thead>
          <tbody>
            <tr class="open">
              <td>{{ from() }}</td>
              <td></td>
              <td>Opening balance</td>
              <td></td>
              <td></td>
              <td class="num">{{ opening() | money }}</td>
            </tr>
            @for (r of rows(); track r.id) {
              <tr>
                <td class="nw">{{ r.date | day }}</td>
                <td class="nw">
                  @if (link(r); as to) {
                    <a [routerLink]="to">{{ r.doc_no }}</a>
                  } @else if (r.doc_type === 'acct.payment' && canPrintPayment()) {
                    <button class="as-link" type="button" title="Print receipt" (click)="print.print('acct.payment', r.source_id)">{{ r.doc_no }}</button>
                  } @else {
                    {{ r.doc_no }}
                  }
                </td>
                <td>{{ r.description }}</td>
                <td class="num">{{ amount(plus(r)) }}</td>
                <td class="num">{{ amount(minus(r)) }}</td>
                <td class="num strong">{{ r.balance | money }}</td>
              </tr>
            }
          </tbody>
          @if (!cursor()) {
            <tfoot>
              <tr>
                <td colspan="3">Closing balance</td>
                <td class="num">{{ totalPlus() | money }}</td>
                <td class="num">{{ totalMinus() | money }}</td>
                <td class="num">{{ closing() | money }}</td>
              </tr>
            </tfoot>
          }
        </table>
      </div>
      @if (cursor()) {
        <div class="pad"><button erp-button size="sm" type="button" [loading]="loading()" (click)="load(cursor())">Load more</button></div>
      }
    }
  `,
  styles: `
    .date {
      display: flex;
      align-items: center;
      gap: var(--sp-2);
      font-size: 13px;
      color: var(--text-muted);
    }
    .pad {
      padding: var(--sp-4);
    }
    .scroll {
      overflow-x: auto;
    }
    @media (max-width: 720px) { .scroll > table { min-width: 620px; } }
    table {
      min-width: 640px;
    }
    .open td {
      color: var(--text-muted);
    }
    .nw {
      white-space: nowrap;
    }
    .strong {
      font-weight: 600;
    }
    a,
    .as-link {
      color: var(--brand-500);
      font-weight: 550;
    }
    .as-link {
      border: 0;
      padding: 0;
      background: none;
      font: inherit;
      font-weight: 550;
      cursor: pointer;
    }
  `,
})
export class PartyLedgerComponent {
  private readonly api = inject(PartiesApi);
  private readonly auth = inject(AuthStore);
  protected readonly print = inject(PrintService);

  readonly partyId = input.required<string>();
  readonly sides = input<LedgerSide[]>(['ar']);
  readonly side = model<LedgerSide>('ar');
  /** Changes when something was posted elsewhere on the page. */
  readonly refresh = input(0);

  protected readonly from = signal(`${today().slice(0, 4)}-01-01`);
  protected readonly to = signal(today());
  protected readonly rows = signal<LedgerRow[]>([]);
  protected readonly opening = signal('0');
  protected readonly cursor = signal<string | null>(null);
  protected readonly loading = signal(false);
  protected readonly error = signal<ProblemDetails | null>(null);

  protected readonly canPrint = computed(() => ['core.customer.print', 'core.vendor.print', 'core.party.print'].some((p) => this.auth.can(p)));
  protected readonly canPrintPayment = computed(() => this.auth.can('acct.receipt.print') || this.auth.can('acct.payment.print'));
  protected readonly plusLabel = computed(() => ({ ar: 'Billed', ap: 'Bills', loan: 'Lent' })[this.side()]);
  protected readonly minusLabel = computed(() => ({ ar: 'Received', ap: 'Paid', loan: 'Repaid' })[this.side()]);
  protected readonly totalPlus = computed(() => toFixed(sum(this.rows().map((r) => this.plus(r))), 2));
  protected readonly totalMinus = computed(() => toFixed(sum(this.rows().map((r) => this.minus(r))), 2));
  protected readonly closing = computed(() => this.rows().at(-1)?.balance ?? this.opening());

  constructor() {
    effect(() => {
      this.partyId();
      this.side();
      this.from();
      this.to();
      this.refresh();
      untracked(() => this.load(null));
    });
  }

  protected load(cursor: string | null): void {
    if (!this.from() || !this.to()) return;
    this.loading.set(true);
    this.error.set(null);
    if (!cursor) this.rows.set([]);
    this.api.ledger(this.partyId(), this.side(), this.from(), this.to(), cursor).subscribe({
      next: (p) => {
        if (!cursor) this.opening.set(p.opening_balance);
        this.rows.update((l) => [...l, ...(p.items ?? [])]);
        this.cursor.set(p.next_cursor || null);
        this.loading.set(false);
      },
      error: (e: unknown) => {
        this.error.set(toProblem(e));
        this.loading.set(false);
      },
    });
  }

  /** What raises the balance: a debit, or a credit on the vendor side (we owe more). */
  protected plus(r: LedgerRow): string {
    return this.side() === 'ap' ? r.credit : r.debit;
  }

  protected minus(r: LedgerRow): string {
    return this.side() === 'ap' ? r.debit : r.credit;
  }

  protected amount(v: string): string {
    return dec(v).eq(0) ? '' : new MoneyPipe().transform(v);
  }

  protected link(r: LedgerRow): string[] | null {
    return docLink(r.doc_type, r.source_id);
  }

  protected sideLabel(s: LedgerSide): string {
    return { ar: 'Sales', ap: 'Purchases', loan: 'Cash lent' }[s];
  }

  protected printStatement(): void {
    this.print.print('acct.party_statement', this.partyId(), { from: this.from(), to: this.to(), side: this.side() });
  }

  protected shareStatement(): void {
    this.print.whatsapp('acct.party_statement', this.partyId(), { from: this.from(), to: this.to(), side: this.side() });
  }
}
