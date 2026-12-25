import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { LookupApi, PartyRef, partyDetail, partyLabel } from '../../shared/data/lookup.api';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import { AutocompleteComponent, ButtonComponent, CardComponent, IconComponent, InputComponent, PageHeaderComponent, SelectComponent } from '../../shared/ui';
import { Tone } from '../../shared/ui/basics';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { dec, sum, toFixed } from '../../shared/util/decimal';
import { addDays } from '../../shared/util/dates';
import { listState, today } from '../../shared/util/load';
import { Bill, PurchaseApi } from './purchase.api';

/** "Paid", "Part paid", "Unpaid" or "Cancelled" from the bill's amounts. */
export function billPayState(b: Pick<Bill, 'status' | 'total' | 'open_amount'>): { label: string; tone: Tone } {
  if (b.status === 'cancelled') return { label: 'Cancelled', tone: 'danger' };
  if (dec(b.open_amount).lte(0)) return { label: 'Paid', tone: 'success' };
  if (dec(b.open_amount).lt(dec(b.total))) return { label: 'Part paid', tone: 'warning' };
  return { label: 'Unpaid', tone: 'info' };
}

/** Vendor bills: what each vendor billed and what is still to pay. */
@Component({
  selector: 'erp-bill-list-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MoneyPipe, AutocompleteComponent, ButtonComponent, CardComponent, IconComponent, InputComponent, PageHeaderComponent, SelectComponent, DataGridComponent],
  template: `
    <erp-page-header title="Vendor bills" subtitle="What vendors charged and what is still to pay">
      @if (canPay) {<a erp-button routerLink="/purchase/pay">Pay a vendor</a>}
      @if (canCreate) {<a erp-button variant="primary" routerLink="/purchase/bills/new"><erp-icon name="plus" [size]="16" />New bill</a>}
    </erp-page-header>
    @if (list.rows().length) {
      <div class="kpis">
        <div><b>{{ total() | money }}</b><span>Billed</span></div>
        <div [class.warn]="open() !== '0.00'"><b>{{ open() | money }}</b><span>Still to pay</span></div>
        <div [class.bad]="late() > 0"><b>{{ late() }}</b><span>Past their due date</span></div>
      </div>
    }
    <erp-card [flush]="true">
      <div class="toolbar">
        <erp-autocomplete class="search" [search]="lookups.searchVendors" [display]="partyLabel" [detail]="partyDetail" [(selected)]="vendor" placeholder="Any vendor" ariaLabel="Vendor" />
        <erp-select class="filter" [options]="statuses" [(value)]="status" ariaLabel="Status" />
        <erp-input class="filter" type="date" [(value)]="from" ariaLabel="From date" />
        <erp-input class="filter" type="date" [(value)]="to" ariaLabel="To date" />
      </div>
      <erp-data-grid
        [columns]="columns"
        [rows]="list.rows()"
        [loading]="list.loading()"
        [error]="list.error()"
        [hasMore]="list.hasMore()"
        emptyTitle="No vendor bills in these dates"
        emptyMessage="Bills appear here when you buy with Quick purchase or bill a goods receipt."
        (loadMore)="list.more()"
        (retry)="list.reload()"
        (rowClick)="openBill($event)"
      />
    </erp-card>
  `,
})
export class BillListPage {
  private readonly api = inject(PurchaseApi);
  private readonly router = inject(Router);
  private readonly ctx = inject(ContextStore);
  protected readonly lookups = inject(LookupApi);
  protected readonly partyLabel = partyLabel;
  protected readonly partyDetail = partyDetail;
  protected readonly statuses = [
    { value: '', label: 'All bills' },
    { value: 'posted', label: 'Posted' },
    { value: 'cancelled', label: 'Cancelled' },
  ];

  protected readonly vendor = signal<PartyRef | null>(null);
  protected readonly status = signal<string | null>('');
  protected readonly from = signal(addDays(today(), -30));
  protected readonly to = signal(today());
  protected readonly list = listState<Bill>((cursor) =>
    this.api.bills({ vendor_id: this.vendor()?.id, status: this.status(), from: this.from(), to: this.to() }, cursor),
  );
  protected readonly total = computed(() => toFixed(sum(this.list.rows().filter((b) => b.status !== 'cancelled').map((b) => b.total)), 2));
  protected readonly open = computed(() => toFixed(sum(this.list.rows().filter((b) => b.status !== 'cancelled').map((b) => b.open_amount)), 2));

  protected readonly late = computed(() => this.list.rows().filter((b) => b.status !== 'cancelled' && dec(b.open_amount).gt(0) && b.due_date.slice(0, 10) < today()).length);
  protected readonly canCreate = inject(AuthStore).can('purchase.bill.create');
  protected readonly canPay = inject(AuthStore).can('acct.payment.create');

  protected readonly columns: GridColumn<Bill>[] = [
    { field: 'doc_no', header: 'Bill', width: '140px' },
    { field: 'doc_date', header: 'Date', type: 'date', width: '110px' },
    { field: 'vendor_name', header: 'Vendor' },
    { field: 'vendor_ref', header: 'Their number' },
    { field: 'total', header: 'Total', type: 'money' },
    { field: 'open_amount', header: 'To pay', type: 'money' },
    { field: 'due_date', header: 'Due', type: 'date', width: '110px' },
    { field: 'status', header: 'Payment', type: 'badge', format: (r) => billPayState(r).label, tone: (r) => billPayState(r).tone },
  ];

  constructor() {
    effect(() => {
      this.vendor();
      this.status();
      this.from();
      this.to();
      this.ctx.companyId();
      this.list.reload();
    });
  }

  protected openBill(b: Bill): void {
    void this.router.navigate(['/purchase/bills', b.id]);
  }
}
