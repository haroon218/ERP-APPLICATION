import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { forkJoin } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { newIdempotencyKey } from '../../core/http/interceptors';
import { ToastService } from '../../core/notify/toast.service';
import { LookupApi, PartyRef, Warehouse, partyDetail, partyLabel, warehouseOptionsFor } from '../../shared/data/lookup.api';
import { MoneyPipe, QtyPipe } from '../../shared/pipes/format.pipes';
import {
  AutocompleteComponent,
  BadgeComponent,
  ButtonComponent,
  CardComponent,
  DecimalInputComponent,
  DialogComponent,
  EmptyStateComponent,
  ErrorStateComponent,
  FormFieldComponent,
  IconComponent,
  InputComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SelectComponent,
  SkeletonComponent,
} from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { opt } from '../../shared/util/body';
import { addDays } from '../../shared/util/dates';
import { listState, today } from '../../shared/util/load';
import { statusLabel, statusTone } from '../../shared/util/status';
import { Comparison, ProcureApi, Quote, Rfq, quoteLines } from './procure.api';

/** Buy → Price requests (RFQ): vendors asked for prices on the same items. */
@Component({
  selector: 'erp-rfq-list-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, ButtonComponent, CardComponent, IconComponent, InputComponent, PageHeaderComponent, SelectComponent, DataGridComponent],
  template: `
    <erp-page-header title="Price requests" subtitle="Vendors asked to quote, compared side by side">
      @if (canCreate) {<a erp-button variant="primary" routerLink="/purchase/rfqs/new"><erp-icon name="plus" [size]="16" />New price request</a>}
    </erp-page-header>
    <erp-card [flush]="true">
      <div class="toolbar">
        <erp-select class="filter" [options]="statuses" [value]="status()" (valueChange)="status.set($event ?? '')" ariaLabel="Status" />
        <erp-input class="filter" type="date" [(value)]="from" ariaLabel="From date" />
        <erp-input class="filter" type="date" [(value)]="to" ariaLabel="To date" />
      </div>
      <erp-data-grid [columns]="columns" [rows]="list.rows()" [loading]="list.loading()" [error]="list.error()" [hasMore]="list.hasMore()"
        emptyTitle="No price requests in these dates" emptyMessage="Ask several vendors for prices and compare them before you order."
        (loadMore)="list.more()" (retry)="list.reload()" (rowClick)="open($event)" />
    </erp-card>
  `,
})
export class RfqListPage {
  private readonly api = inject(ProcureApi);
  private readonly router = inject(Router);
  private readonly ctx = inject(ContextStore);
  protected readonly canCreate = inject(AuthStore).can('purchase.rfq.create');
  protected readonly statuses = [{ value: '', label: 'Any status' }, ...['open', 'awarded', 'cancelled'].map((s) => ({ value: s, label: statusLabel(s) }))];
  protected readonly status = signal('');
  protected readonly from = signal(addDays(today(), -30));
  protected readonly to = signal(today());
  protected readonly list = listState<Rfq>((cursor) => this.api.rfqs({ status: this.status() || null, from: this.from(), to: this.to(), cursor }));
  protected readonly columns: GridColumn<Rfq>[] = [
    { field: 'doc_no', header: 'Request', width: '130px' },
    { field: 'doc_date', header: 'Date', type: 'date', width: '110px' },
    { field: 'quotations', header: 'Quotes', width: '90px', format: (r) => String(r.quotations) },
    { field: 'status', header: 'Status', type: 'badge', width: '120px', format: (r) => statusLabel(r.status), tone: (r) => statusTone(r.status) },
  ];

  constructor() {
    effect(() => {
      this.status();
      this.from();
      this.to();
      this.ctx.companyId();
      this.list.reload();
    });
  }

  protected open(r: Rfq): void {
    void this.router.navigate(['/purchase/rfqs', r.id]);
  }
}

/** One price request: enter each vendor's prices, compare, and award the best one (it becomes a purchase order). */
@Component({
  selector: 'erp-rfq-detail-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    MoneyPipe,
    QtyPipe,
    AutocompleteComponent,
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    DecimalInputComponent,
    DialogComponent,
    EmptyStateComponent,
    ErrorStateComponent,
    FormFieldComponent,
    InputComponent,
    PageHeaderComponent,
    ProblemNoteComponent,
    SelectComponent,
    SkeletonComponent,
  ],
  template: `
    @if (error(); as err) {
      <erp-page-header title="Price request" back="/purchase/rfqs" backLabel="Price requests" />
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (!rfq()) {
      <erp-page-header title="Price request" back="/purchase/rfqs" backLabel="Price requests" />
      <erp-card><erp-skeleton [lines]="5" height="24px" /></erp-card>
    } @else {
      @let r = rfq()!;
      <erp-page-header [title]="r.doc_no" [subtitle]="statusText()" back="/purchase/rfqs" backLabel="Price requests">
        @if (r.status === 'open' && canQuote) {
          <button erp-button variant="primary" type="button" data-add-quote (click)="startQuote()">Enter a vendor's prices</button>
        }
      </erp-page-header>
      <div class="doc-stack">
        <erp-problem-note [problem]="actionError()" />
        <erp-card title="Compare prices" [flush]="true">
          <div class="scroll"><table class="erp-table" aria-label="Price comparison">
            <thead>
              <tr>
                <th>Item</th><th class="num">Qty</th>
                @for (q of quotes(); track q.id) {<th class="num">{{ q.vendor_name }}</th>}
              </tr>
            </thead>
            <tbody>
              @for (l of cmp()?.lines ?? []; track l.rfq_line_id) {
                <tr>
                  <td>{{ l.item_name }}</td>
                  <td class="num">{{ l.entered_qty | qty }}</td>
                  @for (q of quotes(); track q.id) {
                    @let c = cell(l.quotes, q.id);
                    <td class="num" [class.low]="c?.lowest">{{ c ? (c.unit_price | money: 2) : '—' }}</td>
                  }
                </tr>
              }
            </tbody>
            @if (quotes().length) {
              <tfoot>
                <tr><th colspan="2">Total</th>@for (q of quotes(); track q.id) {<th class="num">{{ q.total | money }}</th>}</tr>
                <tr><th colspan="2">Delivers in</th>@for (q of quotes(); track q.id) {<th class="num">{{ q.lead_time_days ? q.lead_time_days + ' days' : 'Not said' }}</th>}</tr>
                <tr>
                  <th colspan="2"></th>
                  @for (q of quotes(); track q.id) {
                    <th class="num">
                      @if (q.status === 'awarded') {
                        <erp-badge tone="success">Awarded</erp-badge>
                      } @else if (r.status === 'open' && canAward) {
                        <button erp-button size="sm" [variant]="q.id === cmp()?.lowest_quotation_id ? 'primary' : 'secondary'" type="button" data-award (click)="startAward(q)">Award</button>
                      } @else {
                        <span class="muted">{{ label(q.status) }}</span>
                      }
                    </th>
                  }
                </tr>
              </tfoot>
            }
          </table></div>
          @if (!quotes().length) {<erp-empty-state title="No prices yet" message="Ask the vendors, then enter each one's prices here. The lowest is marked." />}
        </erp-card>
      </div>
    }

    <erp-dialog title="Enter a vendor's prices" [(visible)]="quoteOpen" [side]="true" width="620px">
      <div class="doc-head">
        <erp-form-field label="Vendor" [required]="true">
          <erp-autocomplete [search]="lookups.searchVendors" [display]="partyLabel" [detail]="partyDetail" [(selected)]="vendor" placeholder="Type a vendor name" ariaLabel="Vendor" />
        </erp-form-field>
        <erp-form-field label="Delivers in (days)"><erp-decimal-input [(value)]="lead" [precision]="0" ariaLabel="Lead time days" /></erp-form-field>
        <erp-form-field label="Valid until"><erp-input type="date" [(value)]="validUntil" ariaLabel="Valid until" /></erp-form-field>
      </div>
      <div class="scroll"><table class="erp-table">
        <thead><tr><th>Item</th><th class="num">Qty</th><th class="num">Unit price</th></tr></thead>
        <tbody>
          @for (l of rfq()?.lines ?? []; track l.id) {
            <tr>
              <td>{{ l.item_name }}</td>
              <td class="num">{{ l.entered_qty | qty }}</td>
              <td class="num"><erp-decimal-input [value]="prices()[l.id] ?? ''" (valueChange)="setPrice(l.id, $event)" [precision]="4" [compact]="true" [ariaLabel]="'Price of ' + l.item_name" /></td>
            </tr>
          }
        </tbody>
      </table></div>
      @if (qError()) {<p class="err" role="alert">{{ qError() }}</p>}
      <div dialog-footer>
        <button erp-button type="button" (click)="quoteOpen.set(false)">Go back</button>
        <button erp-button variant="primary" type="button" [loading]="busy()" data-save-quote (click)="saveQuote()">Save prices</button>
      </div>
    </erp-dialog>

    <erp-dialog [title]="'Award ' + (awardQuote()?.vendor_name ?? '')" [(visible)]="awardOpen">
      <p>A purchase order is made for {{ awardQuote()?.vendor_name }} at these prices ({{ awardQuote()?.total | money }}). The other quotes are turned down.</p>
      <erp-form-field label="Deliver to" [required]="true"><erp-select [options]="warehouseOptions()" [(value)]="warehouseId" ariaLabel="Warehouse" /></erp-form-field>
      <div dialog-footer>
        <button erp-button type="button" (click)="awardOpen.set(false)">Go back</button>
        <button erp-button variant="primary" type="button" [loading]="busy()" [disabled]="!warehouseId()" data-confirm-award (click)="award()">Make purchase order</button>
      </div>
    </erp-dialog>
  `,
  styles: `
    .low { color: var(--success); font-weight: 600; }
    .scroll { overflow-x: auto; }
    .err { color: var(--danger); }
  `,
})
export class RfqDetailPage {
  private readonly api = inject(ProcureApi);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly ctx = inject(ContextStore);
  private readonly auth = inject(AuthStore);
  protected readonly lookups = inject(LookupApi);
  protected readonly partyLabel = partyLabel;
  protected readonly partyDetail = partyDetail;
  protected readonly label = statusLabel;
  protected readonly canQuote = this.auth.can('purchase.rfq.edit');
  protected readonly canAward = this.auth.can('purchase.rfq.approve') && this.auth.can('purchase.order.create');

  readonly id = input.required<string>();

  protected readonly rfq = signal<Rfq | null>(null);
  protected readonly cmp = signal<Comparison | null>(null);
  protected readonly error = signal<ProblemDetails | null>(null);
  protected readonly actionError = signal<ProblemDetails | null>(null);
  protected readonly quotes = computed(() => this.cmp()?.quotations ?? []);
  protected readonly statusText = computed(() => {
    const r = this.rfq();
    return r ? `${statusLabel(r.status)} · ${this.quotes().length} quote${this.quotes().length === 1 ? '' : 's'}` : '';
  });

  protected readonly busy = signal(false);
  protected readonly quoteOpen = signal(false);
  protected readonly vendor = signal<PartyRef | null>(null);
  protected readonly lead = signal('');
  protected readonly validUntil = signal('');
  protected readonly prices = signal<Record<string, string | undefined>>({});
  protected readonly qError = signal('');

  private readonly warehouses = signal<Warehouse[]>([]);
  protected readonly warehouseOptions = computed(() => warehouseOptionsFor(this.warehouses(), this.ctx.branchId()));
  protected readonly awardOpen = signal(false);
  protected readonly awardQuote = signal<Quote | null>(null);
  protected readonly warehouseId = signal<string | null>(null);

  constructor() {
    effect(() => {
      this.id();
      this.load();
    });
    this.lookups.warehouses().subscribe((w) => {
      this.warehouses.set(w);
      this.warehouseId.set(this.warehouseOptions()[0]?.value ?? null);
    });
  }

  protected load(): void {
    this.error.set(null);
    forkJoin([this.api.rfq(this.id()), this.api.comparison(this.id())]).subscribe({
      next: ([r, c]) => {
        this.rfq.set(r);
        this.cmp.set(c);
      },
      error: (e: unknown) => this.error.set(toProblem(e)),
    });
  }

  protected cell<T extends { quotation_id: string }>(list: T[] | null, quoteId: string): T | undefined {
    return (list ?? []).find((x) => x.quotation_id === quoteId);
  }

  protected setPrice(lineId: string, v: string): void {
    this.prices.update((p) => ({ ...p, [lineId]: v }));
  }

  protected startQuote(): void {
    this.vendor.set(null);
    this.lead.set('');
    this.validUntil.set('');
    this.prices.set({});
    this.qError.set('');
    this.quoteOpen.set(true);
  }

  protected saveQuote(): void {
    const r = this.rfq();
    if (!r) return;
    if (!this.vendor()) return this.qError.set('Choose the vendor.');
    const lines = quoteLines(r, this.prices());
    if (!lines) return this.qError.set('Enter a price for every item.');
    this.busy.set(true);
    this.api
      .addQuote(
        { rfq_id: r.id, vendor_id: this.vendor()!.id, lead_time_days: this.lead() ? parseInt(this.lead(), 10) : undefined, valid_until: opt(this.validUntil()), doc_date: today(), lines },
        newIdempotencyKey(),
      )
      .subscribe({
        next: (q) => {
          this.busy.set(false);
          this.quoteOpen.set(false);
          this.toast.success(`Prices from ${q.vendor_name} saved`);
          this.load();
        },
        error: (e: unknown) => {
          this.busy.set(false);
          const p = toProblem(e);
          this.qError.set(p.detail || p.title);
        },
      });
  }

  protected startAward(q: Quote): void {
    this.awardQuote.set(q);
    this.awardOpen.set(true);
  }

  protected award(): void {
    const q = this.awardQuote();
    if (!q || !this.warehouseId()) return;
    this.busy.set(true);
    this.api.award(q.id, this.warehouseId()!, today(), newIdempotencyKey()).subscribe({
      next: (o) => {
        this.busy.set(false);
        this.awardOpen.set(false);
        this.toast.success(`Purchase order ${o.doc_no} made`, 'Approve it to receive the goods.');
        void this.router.navigate(['/purchase/orders', o.id]);
      },
      error: (e: unknown) => {
        this.busy.set(false);
        this.awardOpen.set(false);
        this.actionError.set(toProblem(e));
      },
    });
  }
}
