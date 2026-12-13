import { ChangeDetectionStrategy, Component, effect, inject, signal } from '@angular/core';
import { ContextStore } from '../../core/context/context.store';
import { ApiClient } from '../../core/http/api-client';
import { CardComponent, InputComponent, PageHeaderComponent } from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { listState } from '../../shared/util/load';

/** A unit of a serial item (inventory.SerialRow). */
export interface SerialRow {
  id: string;
  serial_no: string;
  item_code: string;
  item_name: string;
  status: 'in_stock' | 'sold' | 'returned' | 'scrapped';
  cost: string;
  purchased_at: string | null;
  bill_no: string;
  sold_at: string | null;
  invoice_id: string | null;
  invoice_no: string;
  customer_name: string;
  warranty_until: string | null;
}

/** The date part of a date the API sends as a timestamp. */
const day = (v: string | null): string => (v ?? '').slice(0, 10);

/** "Under warranty, 120 days left", "Warranty ended", or '' when the unit has none (not sold, or no warranty). */
export function warrantyText(until: string | null, today: string): string {
  if (!until) return '';
  const days = Math.round((Date.parse(day(until)) - Date.parse(today)) / 86_400_000);
  return days < 0 ? 'Warranty ended' : `Under warranty, ${days} ${days === 1 ? 'day' : 'days'} left`;
}

/** Stock → Serial numbers: find a phone or appliance by its IMEI / serial: bought on, sold to, warranty. */
@Component({
  selector: 'erp-serials-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CardComponent, InputComponent, PageHeaderComponent, DataGridComponent],
  template: `
    <erp-page-header title="Serial numbers" subtitle="Find a unit by its IMEI or serial: which bill brought it, which invoice sold it, and its warranty." />
    <erp-card [flush]="true">
      <div class="bar">
        <erp-input [value]="q()" (valueChange)="q.set($event)" placeholder="IMEI or serial number" ariaLabel="IMEI or serial number" />
      </div>
      <erp-data-grid
        [columns]="columns"
        [rows]="list.rows()"
        [loading]="list.loading()"
        [error]="list.error()"
        emptyTitle="No serial numbers found"
        emptyMessage="Serial numbers are recorded when a serial item is bought (Quick Purchase, Serial / IMEI column)."
        (retry)="list.reload()"
      />
    </erp-card>
  `,
  styles: `
    .bar {
      max-width: 360px;
      padding: var(--sp-3);
    }
  `,
})
export class SerialsPage {
  private readonly api = inject(ApiClient);
  private readonly ctx = inject(ContextStore);
  private readonly today = new Date().toISOString().slice(0, 10);

  protected readonly q = signal('');
  protected readonly list = listState<SerialRow>(() => this.api.list<SerialRow>('/inventory/serials', { q: this.q().trim(), limit: 100 }, { silent: true }));

  protected readonly columns: GridColumn<SerialRow>[] = [
    { field: 'serial_no', header: 'Serial / IMEI', width: '190px' },
    { field: 'item_name', header: 'Item', format: (r) => `${r.item_name} (${r.item_code})` },
    { field: 'status', header: 'Status', type: 'badge', width: '110px', format: (r) => (r.status === 'in_stock' ? 'In stock' : r.status === 'sold' ? 'Sold' : r.status), tone: (r) => (r.status === 'in_stock' ? 'success' : 'neutral') },
    { field: 'bill_no', header: 'Bought', width: '200px', format: (r) => [day(r.purchased_at), r.bill_no].filter(Boolean).join(' · ') },
    { field: 'cost', header: 'Cost', type: 'money', width: '110px' },
    { field: 'invoice_no', header: 'Sold', width: '240px', format: (r) => [day(r.sold_at), r.invoice_no, r.customer_name].filter(Boolean).join(' · ') },
    { field: 'warranty_until', header: 'Warranty', type: 'badge', width: '230px', format: (r) => warrantyText(r.warranty_until, this.today), tone: (r) => (r.warranty_until && day(r.warranty_until) >= this.today ? 'info' : 'neutral') },
  ];

  constructor() {
    effect(() => {
      this.q();
      this.ctx.companyId();
      this.list.reload();
    });
  }
}
