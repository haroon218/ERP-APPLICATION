import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import { LookupApi, LotRef, PartyRef, Warehouse, itemDetail, itemLabel, partyDetail, partyLabel, warehouseOptionsFor } from '../../shared/data/lookup.api';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import {
  AutocompleteComponent,
  ButtonComponent,
  CardComponent,
  ErrorStateComponent,
  FormFieldComponent,
  InputComponent,
  LineColumn,
  LineGridComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SelectComponent,
} from '../../shared/ui';
import { dec, formatMoney, sum, toFixed, toMoneyString } from '../../shared/util/decimal';
import { ItemLine, blankItemLine, itemUoms, linePrecision, lineUomCode, priceIn, reconcileLines } from '../../shared/util/doc-lines';
import { today } from '../../shared/util/load';
import { submitState } from '../../shared/util/submit';
import { returnSavedText } from './return.page';
import { LooseReturnRequest, SalesApi } from './sales.api';

type Refund = LooseReturnRequest['refund_method'];
type GoodsTo = LooseReturnRequest['to_state'];

export interface LooseReturnForm {
  customerId: string;
  warehouseId: string;
  date: string;
  refund: Refund;
  toState: GoodsTo;
  reason: string;
}

/** What is missing before goods can be taken back without their sale. */
export function looseReturnErrors(rows: ItemLine[], f: LooseReturnForm): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!f.warehouseId) errors['warehouse_id'] = 'Choose where the goods go.';
  if (!f.reason.trim()) errors['reason'] = 'Say why there is no sale to return against.';
  if (f.refund === 'credit_note' && !f.customerId) errors['customer_id'] = 'Choose the customer who gets the credit.';
  if (!rows.some((l) => l.item)) errors['lines'] = 'Add at least one item.';
  rows.forEach((l, i) => {
    if (!l.item) return;
    if (dec(l.qty).lte(0)) errors[`lines[${i}].qty`] = 'Enter a quantity.';
    if (l.item.tracking === 'lot' && !l['lot_id']) errors[`lines[${i}].lot_id`] = 'Choose the batch.';
  });
  return errors;
}

/** POST /sales/returns/without-invoice body; a blank price is left for the server. */
export function looseReturnBody(rows: ItemLine[], f: LooseReturnForm): LooseReturnRequest {
  return {
    customer_id: f.customerId || undefined,
    warehouse_id: f.warehouseId,
    date: f.date,
    lines: rows
      .filter((l) => l.item)
      .map((l) => ({
        item_id: l.item!.id,
        qty: l.qty,
        ...(l['lot_id'] ? { lot_id: l['lot_id'] as string } : {}),
        ...(l.price === '' ? {} : { unit_price: toMoneyString(l.price) }),
      })),
    refund_method: f.refund,
    to_state: f.toState,
    reason: f.reason.trim(),
  };
}

/** Goods taken back when nobody can find the sale: items, price given back, and where money and goods go. */
@Component({
  selector: 'erp-loose-return-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MoneyPipe, AutocompleteComponent, ButtonComponent, CardComponent, ErrorStateComponent, FormFieldComponent, InputComponent, LineGridComponent, PageHeaderComponent, ProblemNoteComponent, SelectComponent],
  template: `
    <erp-page-header title="Return without the sale" subtitle="For goods whose invoice cannot be found. They come back at today's cost." back="/sales/returns" backLabel="Sales returns" />
    @if (loadError(); as err) {
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else {
      <div class="doc-split">
        <div class="doc-stack">
          <erp-problem-note [problem]="submit.problem()" />
          <erp-card>
            <div class="doc-head">
              <erp-form-field label="Customer" [hint]="'Leave empty for a walk-in customer.'" [error]="errors()['customer_id']">
                <erp-autocomplete [search]="lookups.searchCustomers" [display]="partyLabel" [detail]="partyDetail" [(selected)]="customer" [invalid]="!!errors()['customer_id']" placeholder="Walk-in customer" ariaLabel="Customer" />
              </erp-form-field>
              <erp-form-field label="Date" [required]="true"><erp-input type="date" [(value)]="date" ariaLabel="Date" /></erp-form-field>
              <erp-form-field label="Goods come into" [required]="true" [error]="errors()['warehouse_id']">
                <erp-select [options]="warehouseOptions()" [(value)]="warehouseId" ariaLabel="Warehouse" />
              </erp-form-field>
              <erp-form-field label="Reason" [required]="true" [error]="errors()['reason']">
                <erp-input [(value)]="reason" placeholder="For example receipt lost" ariaLabel="Reason" />
              </erp-form-field>
            </div>
          </erp-card>
          <erp-card title="Items" [flush]="true">
            <erp-line-grid [columns]="columns()" [rows]="rows()" (rowsChange)="setRows($event)" [newRow]="newRow" (lookupPicked)="picked($event)" />
            @if (errors()['lines']; as msg) {<p class="line-error" role="alert">{{ msg }}</p>}
          </erp-card>
        </div>
        <erp-card title="Money and goods">
          <div class="doc-stack">
            <erp-form-field label="Money"><erp-select [options]="refunds" [(value)]="refund" ariaLabel="Money" /></erp-form-field>
            <erp-form-field label="Goods go"><erp-select [options]="states" [(value)]="toState" ariaLabel="Goods go" /></erp-form-field>
            <dl class="totals">
              <dt class="grand">Give back</dt>
              <dd class="grand">{{ total() | money: 2 : ctx.currency() }}</dd>
            </dl>
            <p class="muted small">Before tax. A blank price takes the customer's price list, then the item price.</p>
            <button erp-button variant="primary" size="lg" type="button" [loading]="submit.saving()" (click)="save()">Save return <kbd>Ctrl S</kbd></button>
          </div>
        </erp-card>
      </div>
    }
  `,
  styles: `
    .small {
      margin: 0;
      font-size: 12.5px;
    }
    .line-error {
      margin: 0;
      padding: var(--sp-2) var(--sp-3);
      color: var(--danger);
      font-size: 13px;
    }
  `,
})
export class LooseReturnPage {
  private readonly api = inject(SalesApi);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  protected readonly ctx = inject(ContextStore);
  protected readonly lookups = inject(LookupApi);
  protected readonly partyLabel = partyLabel;
  protected readonly partyDetail = partyDetail;
  protected readonly newRow = blankItemLine;

  protected readonly submit = submitState();
  protected readonly errors = this.submit.errors;
  protected readonly loadError = signal<ProblemDetails | null>(null);
  private readonly warehouses = signal<Warehouse[]>([]);
  private readonly lots = signal<Record<string, LotRef[]>>({});

  protected readonly customer = signal<PartyRef | null>(null);
  protected readonly date = signal(today());
  protected readonly warehouseId = signal<string | null>(null);
  protected readonly reason = signal('');
  protected readonly refund = signal<Refund | null>('cash');
  protected readonly toState = signal<GoodsTo | null>('available');
  protected readonly rows = signal<ItemLine[]>([blankItemLine()]);

  protected readonly refunds: { value: Refund; label: string }[] = [
    { value: 'cash', label: 'Pay back in cash' },
    { value: 'bank', label: 'Pay back by bank' },
    { value: 'credit_note', label: 'Keep on their account' },
  ];
  protected readonly states: { value: GoodsTo; label: string }[] = [
    { value: 'available', label: 'Back on the shelf' },
    { value: 'damaged', label: 'Damaged, keep aside' },
    { value: 'qc', label: 'To be checked' },
  ];
  protected readonly warehouseOptions = computed(() => warehouseOptionsFor(this.warehouses(), this.ctx.branchId()));
  protected readonly total = computed(() => toFixed(sum(this.rows().filter((l) => l.item).map((l) => l.amount || '0')), 2));
  private readonly hasLots = computed(() => this.rows().some((l) => l.item?.tracking === 'lot'));

  protected readonly columns = computed<LineColumn<ItemLine>[]>(() => [
    { key: 'item', header: 'Item', type: 'lookup', search: this.lookups.searchItems, display: itemLabel, detail: itemDetail, placeholder: 'Type name, code or scan' },
    ...(this.hasLots()
      ? [
          {
            key: 'lot_id',
            header: 'Batch',
            type: 'select' as const,
            width: '180px',
            enabled: (r: ItemLine) => r.item?.tracking === 'lot',
            options: (r: ItemLine) => ((r.item && this.lots()[r.item.id]) || []).map((l) => ({ value: l.lot_id, label: l.lot_no })),
            error: (_: ItemLine, i: number) => this.errors()[`lines[${i}].lot_id`],
          },
        ]
      : []),
    { key: 'qty', header: 'Qty', type: 'decimal', width: '90px', precision: linePrecision, error: (_, i) => this.errors()[`lines[${i}].qty`] },
    { key: 'unit', header: 'Unit', type: 'readonly', width: '80px', format: (r) => lineUomCode(r) },
    { key: 'price', header: 'Price given back', type: 'decimal', width: '130px', precision: 4 },
    { key: 'amount', header: 'Amount', type: 'readonly', width: '110px', numeric: true, format: (r) => (r.amount ? formatMoney(r.amount) : '') },
  ]);

  constructor() {
    inject(ShortcutService).registerFor(inject(DestroyRef), [{ combo: 'ctrl+s', description: 'Save return', handler: () => this.save() }]);
    // A known customer usually keeps the credit; a walk-in is paid back.
    effect(() => {
      const c = this.customer();
      untracked(() => this.refund.set(c ? 'credit_note' : 'cash'));
    });
    this.load();
  }

  protected load(): void {
    this.loadError.set(null);
    this.lookups.warehouses().subscribe({
      next: (w) => {
        this.warehouses.set(w);
        if (!this.warehouseId()) this.warehouseId.set(this.warehouseOptions()[0]?.value ?? null);
      },
      error: (e: unknown) => this.loadError.set(toProblem(e)),
    });
  }

  protected setRows(next: ItemLine[]): void {
    this.rows.set(reconcileLines(this.rows(), next, false));
  }

  /** The server takes the quantity in the item's base unit, so the line is entered in it. */
  protected picked(e: { index: number }): void {
    const item = this.rows()[e.index]?.item;
    if (!item) return;
    const base = itemUoms(item).find((u) => u.uom_id === item.base_uom_id)!;
    const price = priceIn(item, base, 'sales');
    this.setRows(this.rows().map((l, i) => (i === e.index ? { ...l, uom_id: item.base_uom_id, price: dec(price).gt(0) ? price : '', lot_id: '' } : l)));
    if (item.tracking === 'lot') this.lookups.itemLots(item.id).subscribe({ next: (list) => this.lots.update((m) => ({ ...m, [item.id]: list })), error: () => undefined });
  }

  protected save(): void {
    if (this.submit.saving()) return;
    const form: LooseReturnForm = {
      customerId: this.customer()?.id ?? '',
      warehouseId: this.warehouseId() ?? '',
      date: this.date(),
      refund: this.refund() ?? 'cash',
      toState: this.toState() ?? 'available',
      reason: this.reason(),
    };
    if (!this.submit.check(looseReturnErrors(this.rows(), form))) {
      this.toast.warning('Cannot save yet', Object.values(this.errors())[0]);
      return;
    }
    this.submit.run(
      (key) => this.api.returnWithoutInvoice(looseReturnBody(this.rows(), form), key),
      (r) => {
        this.toast.success(returnSavedText(r, this.customer()?.name ?? 'the customer'));
        void this.router.navigateByUrl('/sales/returns');
      },
    );
  }
}
