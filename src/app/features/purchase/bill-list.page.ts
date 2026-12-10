import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { ContextStore } from '../../core/context/context.store';
import { LookupApi, PartyRef, partyDetail, partyLabel } from '../../shared/data/lookup.api';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import { AutocompleteComponent, ButtonComponent, CardComponent, InputComponent, PageHeaderComponent, SelectComponent } from '../../shared/ui';
import { Tone } from '../../shared/ui/basics';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { dec, sum, toFixed } from '../../shared/util/decimal';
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
  imports: [RouterLink, MoneyPipe, AutocompleteComponent, ButtonComponent, CardComponent, InputComponent, PageHeaderComponent, SelectComponent, DataGridComponent],
  template: `
    <erp-page-header title="Vendor bills" subtitle="Bills from Quick Purchase and from goods receipts">
      <a erp-button routerLink="/purchase/payables">Payables</a>
      <a erp-button variant="primary" routerLink="/purchase/pay">Pay a vendor</a>
    </erp-page-header>
    <erp-card [flush]="true">
      <div class="bar">
        <erp-autocomplete [search]="lookups.searchVendors" [display]="partyLabel" [detail]="partyDetail" [(selected)]="vendor" placeholder="Any vendor" ariaLabel="Vendor" />
        <erp-select [options]="statuses" [(value)]="status" ariaLabel="Status" />
        <erp-input type="date" [(value)]="from" ariaLabel="From date" />
        <erp-input type="date" [(value)]="to" ariaLabel="To date" />
      </div>
      @if (list.rows().length) {
        <p class="sum muted">{{ list.rows().length }} bills · total {{ total() | money }} · still to pay <strong>{{ open() | money }}</strong></p>
      }
      <erp-data-grid
        [columns]="columns"
        [rows]="list.rows()"
        [loading]="list.loading()"
        [error]="list.error()"
        [hasMore]="list.hasMore()"
        emptyTitle="No vendor bills"
        emptyMessage="Bills appear here when you buy with Quick Purchase or bill a goods receipt."
        (loadMore)="list.more()"
        (retry)="list.reload()"
        (rowClick)="openBill($event)"
      />
    </erp-card>
  `,
  styles: `
    .bar {
      display: grid;
      grid-template-columns: minmax(0, 300px) 180px 160px 160px;
      gap: var(--sp-3);
      padding: var(--sp-3);
    }
    @media (max-width: 900px) {
      .bar {
        grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
      }
    }
    .sum {
      margin: 0;
      padding: 0 var(--sp-3) var(--sp-2);
      font-size: 13px;
    }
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
  protected readonly from = signal(`${today().slice(0, 7)}-01`);
  protected readonly to = signal(today());
  protected readonly list = listState<Bill>(() =>
    this.api.bills({ vendor_id: this.vendor()?.id, status: this.status(), from: this.from(), to: this.to() }),
  );
  protected readonly total = computed(() => toFixed(sum(this.list.rows().map((b) => b.total)), 2));
  protected readonly open = computed(() => toFixed(sum(this.list.rows().filter((b) => b.status !== 'cancelled').map((b) => b.open_amount)), 2));

  protected readonly columns: GridColumn<Bill>[] = [
    { field: 'doc_no', header: 'Bill', width: '140px' },
    { field: 'doc_date', header: 'Date', type: 'date', width: '110px' },
    { field: 'vendor_name', header: 'Vendor' },
    { field: 'vendor_ref', header: 'Vendor bill no.' },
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
