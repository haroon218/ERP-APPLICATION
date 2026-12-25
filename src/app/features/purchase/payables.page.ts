import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { LookupApi, PartyRef, partyDetail, partyLabel } from '../../shared/data/lookup.api';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import { AutocompleteComponent, ButtonComponent, CardComponent, InputComponent, PageHeaderComponent } from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { sum, toFixed } from '../../shared/util/decimal';
import { loadState, today } from '../../shared/util/load';
import { Payable, PurchaseApi } from './purchase.api';

/** Totals of a payables list: everything open and the overdue part. */
export function payablesTotals(rows: Payable[]): { open: string; overdue: string } {
  return {
    open: toFixed(sum(rows.map((r) => r.open_amount)), 2),
    overdue: toFixed(sum(rows.filter((r) => r.overdue).map((r) => r.open_amount)), 2),
  };
}

/** Payables: what we still owe each vendor, oldest first. A row opens Pay Vendor. */
@Component({
  selector: 'erp-payables-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MoneyPipe, AutocompleteComponent, ButtonComponent, CardComponent, InputComponent, PageHeaderComponent, DataGridComponent],
  template: `
    <erp-page-header title="Payables" subtitle="What we still owe vendors">
      <a erp-button routerLink="/purchase/bills">Vendor bills</a>
      @if (canPay) {<a erp-button variant="primary" routerLink="/purchase/pay">Pay a vendor</a>}
    </erp-page-header>
    <div class="kpis">
      <div><b>{{ totals().open | money }}</b><span>Owed in all</span></div>
      <div [class.bad]="totals().overdue !== '0.00'"><b>{{ totals().overdue | money }}</b><span>Overdue</span></div>
      <div><b>{{ vendors() }}</b><span>{{ vendors() === 1 ? 'Vendor' : 'Vendors' }}</span></div>
    </div>
    <erp-card [flush]="true">
      <div class="toolbar">
        <erp-autocomplete class="search" [search]="lookups.searchVendors" [display]="partyLabel" [detail]="partyDetail" [(selected)]="vendor" placeholder="All vendors" ariaLabel="Vendor" />
        <erp-input class="filter" type="date" [(value)]="asOf" ariaLabel="As of" />
        <label class="chk"><input type="checkbox" [checked]="overdueOnly()" (change)="overdueOnly.set($any($event.target).checked)" /> Overdue only</label>
      </div>
      <erp-data-grid
        [columns]="columns"
        [rows]="rows()"
        [loading]="list.loading()"
        [error]="list.error()"
        dataKey="open_item_id"
        emptyTitle="Nothing owed"
        emptyMessage="Unpaid vendor bills appear here."
        (retry)="load()"
        (rowClick)="pay($event)"
      />
    </erp-card>
  `,
  styles: `
    .chk {
      display: inline-flex;
      gap: var(--sp-2);
      align-items: center;
      font-size: 13px;
    }
  `,
})
export class PayablesPage {
  private readonly api = inject(PurchaseApi);
  private readonly router = inject(Router);
  private readonly ctx = inject(ContextStore);
  protected readonly lookups = inject(LookupApi);
  protected readonly partyLabel = partyLabel;
  protected readonly partyDetail = partyDetail;

  protected readonly vendor = signal<PartyRef | null>(null);
  protected readonly asOf = signal(today());
  protected readonly overdueOnly = signal(false);
  protected readonly list = loadState<Payable[]>();
  protected readonly rows = computed(() => this.list.data() ?? []);
  protected readonly vendors = computed(() => new Set(this.rows().map((r) => r.vendor_id)).size);
  protected readonly canPay = inject(AuthStore).can('acct.payment.create');
  protected readonly totals = computed(() => payablesTotals(this.rows()));

  protected readonly columns: GridColumn<Payable>[] = [
    { field: 'vendor_name', header: 'Vendor' },
    { field: 'doc_no', header: 'Bill', width: '140px' },
    { field: 'doc_date', header: 'Date', type: 'date', width: '110px' },
    { field: 'due_date', header: 'Due', type: 'date', width: '110px' },
    { field: 'amount', header: 'Bill total', type: 'money' },
    { field: 'open_amount', header: 'Still owed', type: 'money' },
    {
      field: 'days_overdue',
      header: 'Late',
      type: 'badge',
      width: '120px',
      format: (r) => (r.overdue ? `${r.days_overdue} ${r.days_overdue === 1 ? 'day' : 'days'}` : 'Not due'),
      tone: (r) => (r.overdue ? 'danger' : 'neutral'),
    },
  ];

  constructor() {
    effect(() => {
      this.vendor();
      this.asOf();
      this.overdueOnly();
      this.ctx.companyId();
      this.load();
    });
  }

  protected load(): void {
    this.list.run(this.api.payables(this.vendor()?.id ?? null, this.asOf(), this.overdueOnly()));
  }

  protected pay(p: Payable): void {
    if (this.canPay) void this.router.navigate(['/purchase/pay'], { queryParams: { vendor_id: p.vendor_id } });
    else if (p.source_type === 'purchase.vendor_bill') void this.router.navigate(['/purchase/bills', p.source_id]);
  }
}
