import { ChangeDetectionStrategy, Component, effect, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { ContextStore } from '../../core/context/context.store';
import { toProblem } from '../../core/errors/problem';
import { ApiClient } from '../../core/http/api-client';
import { ToastService } from '../../core/notify/toast.service';
import { BadgeComponent, ButtonComponent, CardComponent, DialogComponent, EmptyStateComponent, ErrorStateComponent, InputComponent, PageHeaderComponent, SkeletonComponent } from '../../shared/ui';
import { formatMoney } from '../../shared/util/decimal';
import { listState } from '../../shared/util/load';

/** A unit of a serial item (inventory.SerialRow). */
export interface SerialRow {
  id: string;
  serial_no: string;
  item_code: string;
  item_name: string;
  status: 'in_stock' | 'qc' | 'sold' | 'returned' | 'scrapped';
  cost: string;
  purchased_at: string | null;
  bill_no: string;
  sold_at: string | null;
  invoice_id: string | null;
  invoice_no: string;
  customer_name: string;
  warranty_until: string | null;
}

/** One step in a unit's history (inventory.SerialEvent, X7). */
export interface SerialEvent {
  id: string;
  at: string;
  kind: string;
  doc_no: string;
  party_name: string;
  warehouse: string;
  note: string;
}

/** The date part of a date the API sends as a timestamp. */
const day = (v: string | null): string => (v ?? '').slice(0, 10);

/** "Under warranty, 120 days left", "Warranty ended", or '' when the unit has none (not sold, or no warranty). */
export function warrantyText(until: string | null, today: string): string {
  if (!until) return '';
  const days = Math.round((Date.parse(day(until)) - Date.parse(today)) / 86_400_000);
  return days < 0 ? 'Warranty ended' : `Under warranty, ${days} ${days === 1 ? 'day' : 'days'} left`;
}

const EVENT_TEXT: Record<string, string> = {
  purchased: 'Bought',
  purchase_cancelled: 'Purchase cancelled',
  sold: 'Sold',
  sale_cancelled: 'Sale cancelled',
  returned: 'Returned by the customer',
  claim_received: 'Taken in on a warranty claim',
  sent_to_vendor: 'Sent to the vendor',
  back_from_vendor: 'Back from the vendor',
  replaced: 'Replaced by a new unit',
  replacement: 'Given as a replacement',
  claim_delivered: 'Handed back to the customer',
  claim_cancelled: 'Claim closed',
};

/** What happened to a unit, in words. */
export function eventText(kind: string): string {
  return EVENT_TEXT[kind] ?? kind.replace(/_/g, ' ');
}

const STATUS_TEXT: Record<SerialRow['status'], string> = { in_stock: 'In stock', qc: 'Waiting for check', sold: 'Sold', returned: 'Back to vendor', scrapped: 'Scrapped' };

/** The printable warranty card of a sold unit. */
export function warrantyCardHtml(company: string, r: SerialRow): string {
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c);
  const row = (k: string, v: string) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`;
  return `<!doctype html><html><head><title>Warranty card ${esc(r.serial_no)}</title><style>
    body{font-family:system-ui,sans-serif;margin:24px;color:#111}.card{border:2px solid #111;border-radius:8px;padding:20px;max-width:520px}
    h1{font-size:20px;margin:0 0 4px}h2{font-size:14px;font-weight:normal;margin:0 0 16px;color:#444}
    table{border-collapse:collapse;width:100%}th{text-align:left;width:40%;padding:6px 0;color:#444;font-weight:normal}td{padding:6px 0;font-weight:600}
    p{font-size:12px;color:#444;margin-top:16px}</style></head><body><div class="card">
    <h1>${esc(company)}</h1><h2>Warranty card</h2><table>
    ${row('Item', `${r.item_name} (${r.item_code})`)}${row('Serial / IMEI', r.serial_no)}${row('Customer', r.customer_name || 'Walk-in')}
    ${row('Invoice', r.invoice_no)}${row('Sold on', day(r.sold_at))}${row('Warranty until', day(r.warranty_until) || 'No warranty')}
    </table><p>Bring this card and the unit for any warranty claim. The warranty does not cover physical or water damage.</p></div></body></html>`;
}

/** Stock → Serial numbers: find a phone or appliance by its IMEI / serial: bought on, sold to, warranty, history. */
@Component({
  selector: 'erp-serials-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, BadgeComponent, ButtonComponent, CardComponent, DialogComponent, EmptyStateComponent, ErrorStateComponent, InputComponent, PageHeaderComponent, SkeletonComponent],
  template: `
    <erp-page-header title="Serial numbers" subtitle="Find a unit by its IMEI or serial: who it came from, who has it and its warranty" />
    <erp-card [flush]="true">
      <div class="toolbar">
        <erp-input class="search" type="search" [value]="q()" (valueChange)="q.set($event)" placeholder="IMEI or serial number" ariaLabel="IMEI or serial number" />
      </div>
      @if (list.error(); as err) {
        <erp-error-state [problem]="err" (retry)="list.reload()" />
      } @else if (!list.rows().length) {
        @if (list.loading()) {
          <div class="pad"><erp-skeleton [lines]="5" height="24px" /></div>
        } @else {
          <erp-empty-state [title]="q() ? 'No unit has this number' : 'No serial numbers yet'" message="They are recorded when an item kept by serial number is bought: Quick purchase, Serial / IMEI column." />
        }
      } @else {
        <div class="scroll"><table class="erp-table" aria-label="Serial numbers">
          <thead><tr><th>Serial / IMEI</th><th>Item</th><th>Status</th><th>Bought</th><th class="num">Cost</th><th>Sold</th><th>Warranty</th><th></th></tr></thead>
          <tbody>
            @for (r of list.rows(); track r.id) {
              <tr [attr.data-serial]="r.serial_no">
                <td>{{ r.serial_no }}</td>
                <td>{{ r.item_name }} ({{ r.item_code }})</td>
                <td><erp-badge [tone]="r.status === 'in_stock' ? 'success' : 'neutral'">{{ statusText(r) }}</erp-badge></td>
                <td>{{ join(r.purchased_at, r.bill_no) }}</td>
                <td class="num">{{ money(r.cost) }}</td>
                <td>{{ join(r.sold_at, r.invoice_no, r.customer_name) }}</td>
                <td>@if (warranty(r); as w) {<erp-badge [tone]="inWarranty(r) ? 'info' : 'neutral'">{{ w }}</erp-badge>}</td>
                <td class="acts">
                  <button erp-button size="sm" type="button" data-history (click)="openHistory(r)">History</button>
                  @if (r.status === 'sold') {<button erp-button size="sm" type="button" data-warranty-card (click)="printCard(r)">Warranty card</button>}
                </td>
              </tr>
            }
          </tbody>
        </table></div>
      }
    </erp-card>

    <erp-dialog [title]="'History of ' + (shown()?.serial_no ?? '')" [(visible)]="historyOpen" [side]="true" width="640px">
      <table class="erp-table" aria-label="Serial history">
        <thead><tr><th>Date</th><th>What happened</th><th>Document</th><th>Party</th><th>Note</th></tr></thead>
        <tbody>
          @for (e of history(); track e.id) {
            <tr><td>{{ e.at | date: 'mediumDate' }}</td><td>{{ text(e.kind) }}</td><td>{{ e.doc_no }}</td><td>{{ e.party_name }}</td><td>{{ e.note }}</td></tr>
          } @empty {
            <tr><td colspan="5" class="muted">No history recorded for this unit.</td></tr>
          }
        </tbody>
      </table>
      <div dialog-footer><button erp-button type="button" (click)="historyOpen.set(false)">Close</button></div>
    </erp-dialog>
  `,
  styles: `
    .pad {
      padding: var(--sp-4);
    }
    .scroll {
      overflow-x: auto;
    }
    .acts {
      display: flex;
      gap: var(--sp-2);
      justify-content: flex-end;
    }
  `,
})
export class SerialsPage {
  private readonly api = inject(ApiClient);
  private readonly ctx = inject(ContextStore);
  private readonly toast = inject(ToastService);
  private readonly today = new Date().toISOString().slice(0, 10);

  protected readonly q = signal('');
  protected readonly list = listState<SerialRow>(() => this.api.list<SerialRow>('/inventory/serials', { q: this.q().trim(), limit: 100 }, { silent: true }));
  protected readonly historyOpen = signal(false);
  protected readonly shown = signal<SerialRow | null>(null);
  protected readonly history = signal<SerialEvent[]>([]);

  constructor() {
    effect((done) => {
      this.q();
      this.ctx.companyId();
      const timer = setTimeout(() => this.list.reload(), 200);
      done(() => clearTimeout(timer));
    });
  }

  protected statusText(r: SerialRow): string {
    return STATUS_TEXT[r.status] ?? r.status;
  }

  protected join(...parts: (string | null)[]): string {
    return parts
      .map((p, i) => (i === 0 ? day(p) : (p ?? '')))
      .filter(Boolean)
      .join(' · ');
  }

  protected money(v: string): string {
    return formatMoney(v);
  }

  protected warranty(r: SerialRow): string {
    return r.status === 'sold' ? warrantyText(r.warranty_until, this.today) : '';
  }

  protected inWarranty(r: SerialRow): boolean {
    return !!r.warranty_until && day(r.warranty_until) >= this.today;
  }

  protected text(kind: string): string {
    return eventText(kind);
  }

  protected openHistory(r: SerialRow): void {
    this.shown.set(r);
    this.history.set([]);
    this.historyOpen.set(true);
    this.api.list<SerialEvent>(`/inventory/serials/${r.id}/history`, undefined, { silent: true }).subscribe({
      next: (p) => this.history.set(p.data),
      error: (e: unknown) => this.toast.problem(toProblem(e)),
    });
  }

  protected printCard(r: SerialRow): void {
    const frame = document.createElement('iframe');
    frame.style.position = 'fixed';
    frame.style.width = '0';
    frame.style.height = '0';
    frame.style.border = '0';
    frame.setAttribute('aria-hidden', 'true');
    document.body.appendChild(frame);
    const doc = frame.contentDocument;
    if (!doc || !frame.contentWindow) return;
    doc.open();
    doc.write(warrantyCardHtml(this.ctx.company()?.name ?? '', r));
    doc.close();
    frame.contentWindow.focus();
    frame.contentWindow.print();
    setTimeout(() => {
      frame.remove();
      window.focus();
    }, 1000);
  }
}
