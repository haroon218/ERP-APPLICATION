import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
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
      <a erp-button variant="primary" routerLink="/purchase/pay">Pay a vendor</a>
    </erp-page-header>
    <erp-card [flush]="true">
      <div class="bar">
        <erp-autocomplete [search]="lookups.searchVendors" [display]="partyLabel" [detail]="partyDetail" [(selected)]="vendor" placeholder="All vendors" ariaLabel="Vendor" />
        <erp-input type="date" [(value)]="asOf" ariaLabel="As of" />
        <label class="chk"><input type="checkbox" [checked]="overdueOnly()" (change)="overdueOnly.set($any($event.target).checked)" /> Overdue only</label>
      </div>
      @if (rows().length) {
        <p class="sum muted">Owed <strong>{{ totals().open | money }}</strong> · overdue {{ totals().overdue | money }}</p>
      }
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
    .bar {
      display: grid;
      grid-template-columns: minmax(0, 320px) 170px auto;
      gap: var(--sp-3);
      align-items: center;
      padding: var(--sp-3);
    }
    .chk {
      display: inline-flex;
      gap: var(--sp-2);
      align-items: center;
      font-size: 13px;
    }
    .sum {
      margin: 0;
      padding: 0 var(--sp-3) var(--sp-2);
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
      format: (r) => (r.overdue ? `${r.days_overdue} days` : 'Not due'),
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
    void this.router.navigate(['/purchase/pay'], { queryParams: { vendor_id: p.vendor_id } });
  }
}
