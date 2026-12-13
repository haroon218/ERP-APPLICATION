import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { ContextStore } from '../../core/context/context.store';
import { ToastService } from '../../core/notify/toast.service';
import { LookupApi, PartyRef, partyDetail, partyLabel } from '../../shared/data/lookup.api';
import { MoneyPipe, QtyPipe } from '../../shared/pipes/format.pipes';
import {
  AutocompleteComponent,
  ButtonComponent,
  CardComponent,
  DecimalInputComponent,
  ErrorStateComponent,
  FormFieldComponent,
  InputComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SkeletonComponent,
} from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { opt } from '../../shared/util/body';
import { dec, formatMoney, sum, toFixed } from '../../shared/util/decimal';
import { listState, loadState, today } from '../../shared/util/load';
import { submitState } from '../../shared/util/submit';
import { ProcureApi, PurchaseReturn } from './procure.api';
import { Bill, BillLine, PurchaseApi } from './purchase.api';

/** What can still go back on a bill line, in base units. */
export function returnableBillQty(l: Pick<BillLine, 'qty' | 'returned_qty'>): string {
  const left = dec(l.qty).minus(dec(l.returned_qty || 0));
  return left.gt(0) ? left.toString() : '0';
}

/** Buy → Purchase returns: goods sent back to vendors (debit notes). */
@Component({
  selector: 'erp-purchase-return-list-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MoneyPipe, AutocompleteComponent, ButtonComponent, CardComponent, InputComponent, PageHeaderComponent, DataGridComponent],
  template: `
    <erp-page-header title="Purchase returns" subtitle="Goods sent back to vendors">
      <a erp-button routerLink="/purchase/bills">Vendor bills</a>
    </erp-page-header>
    <erp-card [flush]="true">
      <div class="bar">
        <erp-autocomplete [search]="lookups.searchVendors" [display]="partyLabel" [detail]="partyDetail" [(selected)]="vendor" placeholder="Any vendor" ariaLabel="Vendor" />
        <erp-input type="date" [(value)]="from" ariaLabel="From date" />
        <erp-input type="date" [(value)]="to" ariaLabel="To date" />
      </div>
      @if (list.rows().length) {<p class="sum muted">Total sent back <strong>{{ total() | money }}</strong></p>}
      <erp-data-grid [columns]="columns" [rows]="list.rows()" [loading]="list.loading()" [error]="list.error()" [hasMore]="list.hasMore()"
        emptyTitle="No returns in these dates" emptyMessage="To send goods back, open the vendor bill and choose Return to vendor."
        (loadMore)="list.more()" (retry)="list.reload()" (rowClick)="open($event)" />
    </erp-card>
  `,
  styles: `
    .bar { display: grid; grid-template-columns: minmax(0, 300px) 160px 160px; gap: var(--sp-3); padding: var(--sp-3); }
    .sum { margin: 0; padding: 0 var(--sp-3) var(--sp-2); font-size: 13px; }
  `,
})
export class PurchaseReturnListPage {
  private readonly api = inject(ProcureApi);
  private readonly router = inject(Router);
  private readonly ctx = inject(ContextStore);
  protected readonly lookups = inject(LookupApi);
  protected readonly partyLabel = partyLabel;
  protected readonly partyDetail = partyDetail;
  protected readonly vendor = signal<PartyRef | null>(null);
  protected readonly from = signal(`${today().slice(0, 8)}01`);
  protected readonly to = signal(today());
  protected readonly list = listState<PurchaseReturn>(() => this.api.returns({ vendor_id: this.vendor()?.id, from: this.from(), to: this.to() }));
  protected readonly total = computed(() => toFixed(sum(this.list.rows().map((r) => r.total)), 2));
  protected readonly columns: GridColumn<PurchaseReturn>[] = [
    { field: 'doc_no', header: 'Return', width: '130px' },
    { field: 'doc_date', header: 'Date', type: 'date', width: '110px' },
    { field: 'vendor_bill_no', header: 'Bill', width: '130px' },
    { field: 'vendor_name', header: 'Vendor' },
    { field: 'lines', header: 'Items', format: (r) => (r.lines ?? []).map((l) => l.item_name).join(', ') },
    { field: 'total', header: 'Total', type: 'money' },
    { field: 'reason', header: 'Reason' },
  ];

  constructor() {
    effect(() => {
      this.vendor();
      this.from();
      this.to();
      this.ctx.companyId();
      this.list.reload();
    });
  }

  protected open(r: PurchaseReturn): void {
    void this.router.navigate(['/purchase/bills', r.vendor_bill_id]);
  }
}

/** Return goods to the vendor against one bill (?bill=id): the stock goes out and the vendor owes us. */
@Component({
  selector: 'erp-purchase-return-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MoneyPipe, QtyPipe, ButtonComponent, CardComponent, DecimalInputComponent, ErrorStateComponent, FormFieldComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent, SkeletonComponent],
  template: `
    @if (bill.error(); as err) {
      <erp-page-header title="Return to vendor" />
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (!bill.data()) {
      <erp-page-header title="Return to vendor" />
      <erp-card><erp-skeleton [lines]="5" height="24px" /></erp-card>
    } @else {
      @let b = bill.data()!;
      <erp-page-header [title]="'Return to ' + b.vendor_name" [subtitle]="'Against bill ' + b.doc_no">
        <a erp-button [routerLink]="['/purchase/bills', b.id]">Cancel</a>
        <button erp-button variant="primary" type="button" [loading]="submit.saving()" (click)="save()">Post return</button>
      </erp-page-header>
      <div class="doc-stack">
        <erp-problem-note [problem]="submit.problem()" />
        <erp-card>
          <div class="doc-head">
            <erp-form-field label="Date" [required]="true"><erp-input type="date" [(value)]="date" ariaLabel="Date" /></erp-form-field>
            <erp-form-field label="Reason"><erp-input [(value)]="reason" ariaLabel="Reason" /></erp-form-field>
          </div>
        </erp-card>
        <erp-card title="What goes back" [flush]="true">
          <table class="erp-table">
            <thead><tr><th>Item</th><th class="num">Billed</th><th class="num">Price</th><th class="num">Can return</th><th class="num">Return now</th></tr></thead>
            <tbody>
              @for (l of b.lines ?? []; track l.id) {
                <tr>
                  <td>{{ l.item_name }}</td>
                  <td class="num">{{ l.qty | qty }}</td>
                  <td class="num">{{ l.unit_price | money: 4 }}</td>
                  <td class="num">{{ left(l) | qty }}</td>
                  <td class="num">
                    @if (left(l) !== '0') {
                      <erp-decimal-input [value]="qty()[l.id] ?? ''" (valueChange)="setQty(l.id, $event)" [precision]="6" [compact]="true" [ariaLabel]="'Return ' + l.item_name" />
                    }
                  </td>
                </tr>
              }
            </tbody>
          </table>
          @if (errors()['lines']; as msg) {<p class="err" role="alert">{{ msg }}</p>}
        </erp-card>
        <p class="muted">Goods value about {{ value() | money }} before tax. The vendor's balance goes down by the return total; stock leaves at the cost it came in.</p>
      </div>
    }
  `,
  styles: `.err { margin: 0; padding: var(--sp-2) var(--sp-3); color: var(--danger); font-size: 13px; }`,
})
export class PurchaseReturnPage {
  private readonly purchase = inject(PurchaseApi);
  private readonly api = inject(ProcureApi);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);

  /** ?bill= */
  readonly billId = input<string>('', { alias: 'bill' });

  protected readonly bill = loadState<Bill>();
  protected readonly submit = submitState();
  protected readonly errors = this.submit.errors;
  protected readonly date = signal(today());
  protected readonly reason = signal('');
  protected readonly qty = signal<Record<string, string | undefined>>({});
  protected readonly left = returnableBillQty;
  protected readonly value = computed(() =>
    toFixed(sum((this.bill.data()?.lines ?? []).map((l) => (this.qty()[l.id] ? dec(this.qty()[l.id]).times(dec(l.unit_price)).toString() : '0'))), 2),
  );

  constructor() {
    effect(() => {
      this.billId();
      this.load();
    });
  }

  protected load(): void {
    if (this.billId()) this.bill.run(this.purchase.bill(this.billId()));
  }

  protected setQty(id: string, v: string): void {
    this.qty.update((q) => ({ ...q, [id]: v }));
  }

  protected save(): void {
    const b = this.bill.data();
    if (!b) return;
    const lines: { vendor_bill_line_id: string; qty: string }[] = [];
    const errors: Record<string, string> = {};
    for (const l of b.lines ?? []) {
      const q = this.qty()[l.id];
      if (!q || dec(q).lte(0)) continue;
      if (dec(q).gt(dec(returnableBillQty(l)))) errors['lines'] = `${l.item_name}: only ${returnableBillQty(l)} can go back.`;
      lines.push({ vendor_bill_line_id: l.id, qty: q });
    }
    if (!lines.length && !errors['lines']) errors['lines'] = 'Type what goes back.';
    if (!this.submit.check(errors)) return;
    this.submit.run(
      (key) => this.api.createReturn({ vendor_bill_id: b.id, doc_date: this.date(), reason: opt(this.reason()), lines }, key),
      (r) => {
        this.toast.success(`Return ${r.doc_no} posted`, `${formatMoney(r.total)} off what you owe ${b.vendor_name}.`);
        void this.router.navigate(['/purchase/bills', b.id]);
      },
    );
  }
}
