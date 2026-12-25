import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { catchError, forkJoin, of } from 'rxjs';
import { ToastService } from '../../core/notify/toast.service';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import { ItemRef, LookupApi } from '../../shared/data/lookup.api';
import { QtyPipe } from '../../shared/pipes/format.pipes';
import {
  ButtonComponent,
  CardComponent,
  DecimalInputComponent,
  EmptyStateComponent,
  ErrorStateComponent,
  FormActionsComponent,
  FormFieldComponent,
  InputComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SkeletonComponent,
} from '../../shared/ui';
import { opt } from '../../shared/util/body';
import { dec, div, toFixed } from '../../shared/util/decimal';
import { serialList, trimZeros } from '../../shared/util/doc-lines';
import { loadState, today } from '../../shared/util/load';
import { submitState } from '../../shared/util/submit';
import { unitCodes } from './doc-bits';
import { Order, OrderLine, PurchaseApi, ReceiveRequest } from './purchase.api';

export interface ReceiveRow {
  line: OrderLine;
  /** Still to come, in the unit the line was ordered in. */
  open: string;
  qty: string;
  lot_no: string;
  expiry_date: string;
  /** Pieces counted, for items kept in two measures. */
  qty2?: string;
  /** Serial numbers as typed or scanned, for items kept by serial number. */
  serials?: string;
}

/** How many serial numbers a line needs: one for each unit in the item's base unit. */
export function serialsNeeded(r: Pick<ReceiveRow, 'line' | 'qty'>): string {
  const factor = dec(r.line.uom_factor).gt(0) ? r.line.uom_factor : '1';
  return dec(r.qty || '0').times(dec(factor)).toString();
}

/** Rows of the receive screen: open order lines, prefilled with what is still to come. */
export function receiveRows(o: Order): ReceiveRow[] {
  return (o.lines ?? [])
    .map((line) => {
      const factor = dec(line.uom_factor).gt(0) ? line.uom_factor : '1';
      const left = dec(line.qty).minus(dec(line.qty_received));
      const open = left.gt(0) ? trimZeros(toFixed(div(left, factor), 6)) : '0';
      return { line, open, qty: open, lot_no: '', expiry_date: '' };
    })
    .filter((r) => dec(r.open).gt(0));
}

/** POST /purchase/orders/{id}/receive body. Lines with nothing received are left out. */
export function receiveBody(docDate: string, vendorRef: string, rows: ReceiveRow[], check = false): ReceiveRequest {
  return {
    doc_date: docDate,
    ...(check ? { qc_required: true } : {}),
    vendor_ref: opt(vendorRef),
    lines: rows
      .filter((r) => r.qty !== '' && dec(r.qty).gt(0))
      .map((r) => ({
        po_line_id: r.line.id,
        entered_qty: r.qty,
        entered_uom_id: r.line.entered_uom_id || undefined,
        lot_no: opt(r.lot_no),
        expiry_date: opt(r.expiry_date),
        ...(r.qty2 && dec(r.qty2).gt(0) ? { qty2: r.qty2 } : {}),
        ...(r.serials ? { serials: serialList(r.serials) } : {}),
      })),
  };
}

/** Receive goods against an approved purchase order: stock comes in (a GRN), the bill comes later. */
@Component({
  selector: 'erp-receive-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    QtyPipe,
    ButtonComponent,
    CardComponent,
    DecimalInputComponent,
    EmptyStateComponent,
    ErrorStateComponent,
    FormActionsComponent,
    FormFieldComponent,
    InputComponent,
    PageHeaderComponent,
    ProblemNoteComponent,
    SkeletonComponent,
  ],
  template: `
    <erp-page-header title="Receive goods" [subtitle]="order.data() ? order.data()!.doc_no + ' · ' + order.data()!.vendor_name : ''" [back]="['/purchase/orders', id()]" [backLabel]="order.data()?.doc_no ?? 'Purchase order'" />

    @if (order.error(); as err) {
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (!order.data()) {
      <erp-card><erp-skeleton [lines]="5" height="28px" /></erp-card>
    } @else if (!rows().length) {
      <erp-card>
        <erp-empty-state title="Everything has come in" message="Nothing is left to receive on this order.">
          <a erp-button [routerLink]="['/purchase/orders', id()]">Open the order</a>
        </erp-empty-state>
      </erp-card>
    } @else {
      <div class="doc-stack">
        <erp-problem-note [problem]="submit.problem()" />
        <erp-card>
          <div class="doc-head">
            <erp-form-field label="Received on" [required]="true" [error]="errors()['doc_date']">
              <erp-input type="date" [(value)]="docDate" ariaLabel="Received on" />
            </erp-form-field>
            <erp-form-field label="Delivery note number">
              <erp-input [(value)]="vendorRef" placeholder="From the vendor's paper" ariaLabel="Delivery note number" />
            </erp-form-field>
            <label class="chk"><input type="checkbox" data-qc [checked]="check()" (change)="check.set($any($event.target).checked)" /> Hold for a quality check</label>
          </div>
        </erp-card>
        <erp-card title="What arrived" [flush]="true">
          <div card-actions>
            <button erp-button size="sm" type="button" (click)="fill('all')">All arrived</button>
            <button erp-button size="sm" variant="ghost" type="button" (click)="fill('none')">Clear</button>
          </div>
          <div class="scroll">
            <table class="erp-table">
              <thead>
                <tr>
                  <th>Item</th>
                  <th class="num">Ordered</th>
                  <th class="num">Still to come</th>
                  <th class="num">Received now</th>
                  @if (duals()) {<th class="num">Pieces counted</th>}
                  @if (units()) {<th>Serial numbers</th>}
                  @if (batches()) {<th>Batch number</th><th>Expiry</th>}
                </tr>
              </thead>
              <tbody>
                @for (r of rows(); track r.line.id; let i = $index) {
                  <tr>
                    <td>{{ r.line.item_name }}</td>
                    <td class="num">{{ r.line.entered_qty | qty }} {{ unit(r) }}</td>
                    <td class="num">{{ r.open | qty }} {{ unit(r) }}</td>
                    <td class="cell">
                      <erp-decimal-input [compact]="true" [value]="r.qty" (valueChange)="set(i, 'qty', $event)" [precision]="6" [suffix]="unit(r)" [invalid]="!!errors()['lines[' + i + '].entered_qty']" [ariaLabel]="'Received now, ' + r.line.item_name" />
                    </td>
                    @if (duals()) {
                      <td class="cell">
                        @if (items()[r.line.item_id]?.track_mode === 'dual') {
                          <erp-decimal-input [compact]="true" [value]="r.qty2 ?? ''" (valueChange)="set(i, 'qty2', $event)" [precision]="3" [suffix]="items()[r.line.item_id].secondary_uom_code ?? ''" [ariaLabel]="'Pieces, ' + r.line.item_name" />
                        }
                      </td>
                    }
                    @if (units()) {
                      <td class="serials">
                        @if (serial(r)) {
                          <erp-input [compact]="true" [value]="r.serials ?? ''" (valueChange)="set(i, 'serials', $event)" placeholder="Scan or type, with a space between" [invalid]="!!errors()['lines[' + i + '].serials']" [ariaLabel]="'Serial numbers, ' + r.line.item_name" />
                          <span class="count" [class.ok]="entered(r) === needed(r)">{{ entered(r) }} of {{ needed(r) }}</span>
                        }
                      </td>
                    }
                    @if (batches()) {
                      <td class="cell">@if (batch(r)) {<erp-input [compact]="true" [value]="r.lot_no" (valueChange)="set(i, 'lot_no', $event)" [ariaLabel]="'Batch, ' + r.line.item_name" />}</td>
                      <td class="cell">@if (batch(r)) {<erp-input type="date" [compact]="true" [value]="r.expiry_date" (valueChange)="set(i, 'expiry_date', $event)" [ariaLabel]="'Expiry, ' + r.line.item_name" />}</td>
                    }
                  </tr>
                }
              </tbody>
            </table>
          </div>
          @if (lineError(); as msg) {<p class="line-error" role="alert">{{ msg }}</p>}
        </erp-card>
        <erp-form-actions>
          <span form-info>{{ arriving() }} of {{ rows().length }} {{ rows().length === 1 ? 'item' : 'items' }} arriving</span>
          <a erp-button [routerLink]="['/purchase/orders', id()]">Cancel</a>
          <button erp-button variant="primary" type="button" data-save-receipt [loading]="submit.saving()" (click)="save()">Save receipt <kbd>Ctrl S</kbd></button>
        </erp-form-actions>
      </div>
    }
  `,
  styles: `
    .scroll {
      overflow-x: auto;
    }
    .cell {
      width: 170px;
      min-width: 130px;
    }
    .serials {
      min-width: 240px;
    }
    .count {
      font-size: 12.5px;
      color: var(--text-muted);
    }
    .count.ok {
      color: var(--success);
    }
    .chk {
      display: flex;
      gap: var(--sp-2);
      align-items: center;
      align-self: end;
      min-height: 38px;
    }
    .line-error {
      margin: 0;
      padding: var(--sp-2) var(--sp-3);
      color: var(--danger);
      font-size: 13px;
    }
  `,
})
export class ReceivePage {
  private readonly api = inject(PurchaseApi);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly lookups = inject(LookupApi);

  readonly id = input.required<string>();

  protected readonly order = loadState<Order>();
  protected readonly submit = submitState();
  protected readonly errors = this.submit.errors;
  protected readonly docDate = signal(today());
  protected readonly vendorRef = signal('');
  protected readonly rows = signal<ReceiveRow[]>([]);
  protected readonly check = signal(false);
  protected readonly arriving = computed(() => this.rows().filter((r) => dec(r.qty || '0').gt(0)).length);
  protected readonly items = signal<Record<string, ItemRef>>({});
  protected readonly batches = computed(() => this.rows().some((r) => this.batch(r)));
  protected readonly units = computed(() => this.rows().some((r) => this.serial(r)));
  protected readonly needed = serialsNeeded;
  protected readonly duals = computed(() => this.rows().some((r) => this.items()[r.line.item_id]?.track_mode === 'dual'));
  protected readonly lineError = computed(() => Object.entries(this.errors()).find(([k]) => k.startsWith('lines'))?.[1] ?? '');
  private readonly codes = unitCodes();

  constructor() {
    inject(ShortcutService).registerFor(inject(DestroyRef), [{ combo: 'ctrl+s', description: 'Save the receipt', handler: () => this.save() }]);
    effect(() => {
      this.id();
      this.load();
    });
  }

  protected load(): void {
    this.order.run(this.api.order(this.id()), (o) => {
      const rows = receiveRows(o);
      this.rows.set(rows);
      // The order says only the item's name; whether it is kept by batch comes from the item.
      const ids = [...new Set(rows.map((r) => r.line.item_id))];
      if (ids.length) {
        forkJoin(ids.map((i) => this.lookups.item(i).pipe(catchError(() => of(null))))).subscribe((list) =>
          this.items.set(Object.fromEntries(list.filter((x): x is ItemRef => !!x).map((x) => [x.id, x]))),
        );
      }
    });
  }

  protected batch(r: ReceiveRow): boolean {
    return this.items()[r.line.item_id]?.tracking === 'lot';
  }

  protected serial(r: ReceiveRow): boolean {
    return this.items()[r.line.item_id]?.tracking === 'serial';
  }

  protected entered(r: ReceiveRow): string {
    return String(serialList(r.serials).length);
  }

  protected unit(r: ReceiveRow): string {
    return this.codes()[r.line.entered_uom_id] ?? '';
  }

  protected fill(how: 'all' | 'none'): void {
    this.rows.update((list) => list.map((r) => ({ ...r, qty: how === 'all' ? r.open : '' })));
  }

  protected set(i: number, key: 'qty' | 'qty2' | 'serials' | 'lot_no' | 'expiry_date', value: string): void {
    this.rows.update((list) => list.map((r, j) => (j === i ? { ...r, [key]: value } : r)));
  }

  protected save(): void {
    const errors: Record<string, string> = {};
    if (!this.docDate()) errors['doc_date'] = 'Enter the date.';
    if (!this.arriving()) errors['lines'] = 'Enter the quantity received on at least one line.';
    this.rows().forEach((r, i) => {
      if (dec(r.qty || '0').gt(0) && this.items()[r.line.item_id]?.has_expiry && !r.expiry_date) errors[`lines[${i}].expiry_date`] = `${r.line.item_name}: enter the expiry date of the batch.`;
      if (this.serial(r) && dec(r.qty || '0').gt(0) && this.entered(r) !== serialsNeeded(r)) errors[`lines[${i}].serials`] = `${r.line.item_name}: enter ${serialsNeeded(r)} serial numbers, one for each unit. ${this.entered(r)} entered.`;
    });
    if (!this.submit.check(errors)) return;
    this.submit.run(
      (key) => this.api.receive(this.id(), receiveBody(this.docDate(), this.vendorRef(), this.rows(), this.check()), key),
      (grn) => {
        this.toast.success(`Goods receipt ${grn.doc_no} saved`, this.check() ? 'It waits for the quality check.' : 'The stock is in. Bill it when the vendor invoice arrives.');
        void this.router.navigate(['/purchase/grns', grn.id]);
      },
    );
  }
}
