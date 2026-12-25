import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { catchError, forkJoin, map, of } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ApiClient } from '../../core/http/api-client';
import { ToastService } from '../../core/notify/toast.service';
import { LookupApi, Warehouse, warehouseOptionsFor } from '../../shared/data/lookup.api';
import { ButtonComponent, CardComponent, DecimalInputComponent, EmptyStateComponent, ErrorStateComponent, PageHeaderComponent, SelectComponent, SkeletonComponent } from '../../shared/ui';
import { formatMoney } from '../../shared/util/decimal';
import { trimZeros } from '../../shared/util/doc-lines';
import { today } from '../../shared/util/load';
import { ReorderRow, ordersFrom } from './stock-setup';

/**
 * Buy → Reorder Suggestions (C5): items at or below their reorder level, how much to order (up to the maximum,
 * or back to the level) and from whom (the vendor it was last bought from). One button makes a draft purchase
 * order per vendor.
 */
@Component({
  selector: 'erp-reorder-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, ButtonComponent, CardComponent, DecimalInputComponent, EmptyStateComponent, ErrorStateComponent, PageHeaderComponent, SelectComponent, SkeletonComponent],
  template: `
    <erp-page-header title="Reorder suggestions" subtitle="Items running low, how much to order and from whom">
      <button erp-button type="button" data-refresh-reorder [loading]="busy()" (click)="refresh()">Check stock now</button>
      @if (canOrder && orders().length) {
        <button erp-button variant="primary" type="button" data-make-orders [loading]="busy()" (click)="makeOrders()">
          Make {{ orders().length }} purchase order{{ orders().length === 1 ? '' : 's' }}
        </button>
      }
    </erp-page-header>
    @if (error(); as err) {
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else {
      @if (rows().length) {
        <div class="kpis">
          <div class="warn"><b>{{ rows().length }}</b><span>Items running low</span></div>
          <div><b>{{ orders().length }}</b><span>Orders to make, one per vendor</span></div>
          <div [class.bad]="noVendor() > 0"><b>{{ noVendor() }}</b><span>Without a vendor</span></div>
        </div>
      }
      <erp-card [flush]="true">
        @if (!rows().length) {
          @if (loading()) {
            <div class="pad"><erp-skeleton [lines]="5" height="24px" /></div>
          } @else {
            <erp-empty-state title="Nothing is running low" message="Give an item a reorder level and it shows here when its stock falls to that." />
          }
        } @else {
        @if (canOrder) {
          <div class="toolbar"><span class="muted">Receive into</span><erp-select class="filter" [options]="warehouseOptions()" [(value)]="warehouseId" ariaLabel="Warehouse" /></div>
        }
        <div class="scroll"><table class="erp-table" aria-label="Reorder suggestions">
          <thead><tr><th>Item</th><th class="num">On hand</th><th class="num">Reorder level</th><th class="num">Order</th><th>Unit</th><th>Vendor</th><th class="num">Last price</th></tr></thead>
          <tbody>
            @for (r of rows(); track r.item_id) {
              <tr>
                <td><a [routerLink]="['/items', r.item_id]">{{ r.name }}</a>&ngsp;<span class="muted">{{ r.code }}</span></td>
                <td class="num">{{ qty(r.on_hand) }}</td>
                <td class="num">{{ qty(r.reorder_level) }}</td>
                <td class="num order"><erp-decimal-input [value]="orderQty(r)" (valueChange)="setQty(r, $event)" [precision]="3" [ariaLabel]="'Order ' + r.code" /></td>
                <td>{{ r.uom }}</td>
                <td>{{ r.vendor_name || 'Not bought yet' }}</td>
                <td class="num">{{ r.last_price ? money(r.last_price) : '' }}</td>
              </tr>
            }
          </tbody>
        </table></div>
        }
      </erp-card>
      @if (noVendor()) {
        <p class="muted">{{ noVendor() }} item{{ noVendor() === 1 ? ' has' : 's have' }} no vendor yet: name one on the item, tab Buying, or buy {{ noVendor() === 1 ? 'it' : 'them' }} once with Quick purchase.</p>
      }
    }
  `,
  styles: `
    .pad { padding: var(--sp-4); }
    .scroll { overflow-x: auto; }
    .order { width: 140px; }
  `,
})
export class ReorderPage {
  private readonly api = inject(ApiClient);
  private readonly toast = inject(ToastService);
  private readonly ctx = inject(ContextStore);
  protected readonly canOrder = inject(AuthStore).can('purchase.order.create');

  protected readonly rows = signal<ReorderRow[]>([]);
  protected readonly error = signal<ProblemDetails | null>(null);
  protected readonly busy = signal(false);
  protected readonly loading = signal(false);
  private readonly changed = signal<Record<string, string>>({});
  private readonly warehouses = signal<Warehouse[]>([]);
  protected readonly warehouseOptions = computed(() => warehouseOptionsFor(this.warehouses(), this.ctx.branchId()));
  protected readonly warehouseId = signal<string | null>(null);
  protected readonly orders = computed(() => ordersFrom(this.rows(), this.changed(), this.warehouseId() ?? '', today()));
  protected readonly noVendor = computed(() => this.rows().filter((r) => !r.vendor_id).length);

  constructor() {
    inject(LookupApi)
      .warehouses()
      .subscribe({
        next: (w) => {
          this.warehouses.set(w);
          this.warehouseId.set(this.warehouseOptions()[0]?.value ?? null);
        },
        error: () => this.warehouses.set([]),
      });
    this.load();
  }

  protected load(): void {
    this.error.set(null);
    this.loading.set(true);
    this.api
      .get<{ items: ReorderRow[] | null }>('/inventory/reorder-suggestions', undefined, { silent: true })
      .pipe(map((r) => r.items ?? []))
      .subscribe({
        next: (r) => {
          this.rows.set(r);
          this.loading.set(false);
        },
        error: (e: unknown) => {
          this.error.set(toProblem(e));
          this.loading.set(false);
        },
      });
  }

  protected qty(v: string): string {
    return trimZeros(v);
  }

  protected money(v: string): string {
    return formatMoney(v);
  }

  protected orderQty(r: ReorderRow): string {
    return this.changed()[r.item_id] ?? trimZeros(r.suggested_qty);
  }

  protected setQty(r: ReorderRow, v: string): void {
    this.changed.update((c) => ({ ...c, [r.item_id]: v }));
  }

  /** Writes the low-stock notifications as well. */
  protected refresh(): void {
    this.busy.set(true);
    this.api.post<{ created: number }>('/inventory/reorder-suggestions/refresh', {}, { silent: true }).subscribe({
      next: (r) => {
        this.busy.set(false);
        this.toast.success(r.created ? `${r.created} more item${r.created === 1 ? ' is' : 's are'} running low` : 'Nothing new is running low');
        this.load();
      },
      error: (e: unknown) => {
        this.busy.set(false);
        this.toast.error('Could not check', toProblem(e).detail);
      },
    });
  }

  protected makeOrders(): void {
    if (!this.warehouseId()) {
      this.toast.error('Choose the warehouse', 'Say where the goods will be received.');
      return;
    }
    this.busy.set(true);
    const calls = this.orders().map((o) =>
      this.api.post<{ doc_no: string }>('/purchase/orders', o, { silent: true }).pipe(
        map((po) => po.doc_no),
        catchError((e: unknown) => of('! ' + (toProblem(e).detail || 'failed'))),
      ),
    );
    forkJoin(calls).subscribe((res) => {
      this.busy.set(false);
      const made = res.filter((d) => !d.startsWith('! '));
      const failed = res.filter((d) => d.startsWith('! '));
      if (made.length) this.toast.success(`${made.length} purchase order${made.length === 1 ? '' : 's'} made`, made.join(', ') + ' — open Buy → Purchase Orders to send them.');
      if (failed.length) this.toast.error(`${failed.length} could not be made`, failed[0].slice(2));
    });
  }
}
