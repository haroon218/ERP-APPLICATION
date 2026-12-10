import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { ToastService } from '../../core/notify/toast.service';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import { QtyPipe } from '../../shared/pipes/format.pipes';
import {
  ButtonComponent,
  CardComponent,
  DecimalInputComponent,
  ErrorStateComponent,
  FormFieldComponent,
  InputComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SkeletonComponent,
} from '../../shared/ui';
import { opt } from '../../shared/util/body';
import { dec, div, toFixed } from '../../shared/util/decimal';
import { trimZeros } from '../../shared/util/doc-lines';
import { loadState, today } from '../../shared/util/load';
import { submitState } from '../../shared/util/submit';
import { Order, OrderLine, PurchaseApi, ReceiveRequest } from './purchase.api';

export interface ReceiveRow {
  line: OrderLine;
  /** Still to come, in the unit the line was ordered in. */
  open: string;
  qty: string;
  lot_no: string;
  expiry_date: string;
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
export function receiveBody(docDate: string, vendorRef: string, rows: ReceiveRow[]): ReceiveRequest {
  return {
    doc_date: docDate,
    vendor_ref: opt(vendorRef),
    lines: rows
      .filter((r) => r.qty !== '' && dec(r.qty).gt(0))
      .map((r) => ({
        po_line_id: r.line.id,
        entered_qty: r.qty,
        entered_uom_id: r.line.entered_uom_id || undefined,
        lot_no: opt(r.lot_no),
        expiry_date: opt(r.expiry_date),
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
    ErrorStateComponent,
    FormFieldComponent,
    InputComponent,
    PageHeaderComponent,
    ProblemNoteComponent,
    SkeletonComponent,
  ],
  template: `
    <erp-page-header [title]="'Receive goods' + (order.data() ? ' · ' + order.data()!.doc_no : '')" [subtitle]="order.data()?.vendor_name ?? ''">
      <a erp-button [routerLink]="['/purchase/orders', id()]">Back to order</a>
      <button erp-button variant="primary" type="button" [loading]="submit.saving()" (click)="save()">Save receipt <kbd>Ctrl S</kbd></button>
    </erp-page-header>

    @if (order.error(); as err) {
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (!order.data()) {
      <erp-card><erp-skeleton [lines]="5" height="28px" /></erp-card>
    } @else {
      <div class="doc-stack">
        <erp-problem-note [problem]="submit.problem()" />
        <erp-card>
          <div class="doc-head">
            <erp-form-field label="Received on" [required]="true" [error]="errors()['doc_date']">
              <erp-input type="date" [(value)]="docDate" ariaLabel="Received on" />
            </erp-form-field>
            <erp-form-field label="Delivery note no." hint="The number on the vendor's delivery note.">
              <erp-input [(value)]="vendorRef" ariaLabel="Delivery note number" />
            </erp-form-field>
          </div>
        </erp-card>
        <erp-card title="What arrived" [flush]="true">
          @if (!rows().length) {
            <p class="pad muted">Everything on this order has been received.</p>
          } @else {
            <table class="erp-table">
              <thead>
                <tr><th>Item</th><th class="num">Ordered</th><th class="num">Still to come</th><th class="num">Received now</th><th>Lot no.</th><th>Expiry</th></tr>
              </thead>
              <tbody>
                @for (r of rows(); track r.line.id; let i = $index) {
                  <tr>
                    <td>{{ r.line.item_name }}</td>
                    <td class="num">{{ r.line.entered_qty | qty }}</td>
                    <td class="num">{{ r.open | qty }}</td>
                    <td class="num cell">
                      <erp-decimal-input [compact]="true" [value]="r.qty" (valueChange)="set(i, 'qty', $event)" [precision]="6" [invalid]="!!errors()['lines[' + i + '].entered_qty']" [ariaLabel]="'Received now, ' + r.line.item_name" />
                    </td>
                    <td class="cell"><erp-input [compact]="true" [value]="r.lot_no" (valueChange)="set(i, 'lot_no', $event)" [ariaLabel]="'Lot, ' + r.line.item_name" /></td>
                    <td class="cell"><erp-input type="date" [compact]="true" [value]="r.expiry_date" (valueChange)="set(i, 'expiry_date', $event)" [ariaLabel]="'Expiry, ' + r.line.item_name" /></td>
                  </tr>
                }
              </tbody>
            </table>
            @if (errors()['lines']; as msg) {
              <p class="line-error" role="alert">{{ msg }}</p>
            }
          }
        </erp-card>
      </div>
    }
  `,
  styles: `
    .pad {
      padding: var(--sp-4);
      margin: 0;
    }
    .cell {
      width: 150px;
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

  readonly id = input.required<string>();

  protected readonly order = loadState<Order>();
  protected readonly submit = submitState();
  protected readonly errors = this.submit.errors;
  protected readonly docDate = signal(today());
  protected readonly vendorRef = signal('');
  protected readonly rows = signal<ReceiveRow[]>([]);
  protected readonly anything = computed(() => this.rows().some((r) => dec(r.qty).gt(0)));

  constructor() {
    inject(ShortcutService).registerFor(inject(DestroyRef), [{ combo: 'ctrl+s', description: 'Save the receipt', handler: () => this.save() }]);
    effect(() => {
      this.id();
      this.load();
    });
  }

  protected load(): void {
    this.order.run(this.api.order(this.id()), (o) => this.rows.set(receiveRows(o)));
  }

  protected set(i: number, key: 'qty' | 'lot_no' | 'expiry_date', value: string): void {
    this.rows.update((list) => list.map((r, j) => (j === i ? { ...r, [key]: value } : r)));
  }

  protected save(): void {
    const errors: Record<string, string> = {};
    if (!this.docDate()) errors['doc_date'] = 'Enter the date.';
    if (!this.anything()) errors['lines'] = 'Enter the quantity received on at least one line.';
    if (!this.submit.check(errors)) return;
    this.submit.run(
      (key) => this.api.receive(this.id(), receiveBody(this.docDate(), this.vendorRef(), this.rows()), key),
      (grn) => {
        this.toast.success(`Goods receipt ${grn.doc_no} saved`, 'The stock is in. Bill it when the vendor invoice arrives.');
        void this.router.navigate(['/purchase/grns', grn.id]);
      },
    );
  }
}
