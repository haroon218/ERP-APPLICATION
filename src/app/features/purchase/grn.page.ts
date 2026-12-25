import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ToastService } from '../../core/notify/toast.service';
import { DayPipe, MoneyPipe, QtyPipe } from '../../shared/pipes/format.pipes';
import {
  BadgeComponent,
  ButtonComponent,
  CardComponent,
  DecimalInputComponent,
  DialogComponent,
  ErrorStateComponent,
  FactsComponent,
  FormFieldComponent,
  InputComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SkeletonComponent,
} from '../../shared/ui';
import { opt } from '../../shared/util/body';
import { dateOnly } from '../../shared/util/dates';
import { dec, sum } from '../../shared/util/decimal';
import { trimZeros } from '../../shared/util/doc-lines';
import { loadState, today } from '../../shared/util/load';
import { statusLabel, statusTone } from '../../shared/util/status';
import { submitState } from '../../shared/util/submit';
import { PrintButtonComponent, warehouseNames } from './doc-bits';
import { Grn, GrnLine, PurchaseApi } from './purchase.api';

/** Where a received line stands with its quality check, in words. */
export function checkText(l: Pick<GrnLine, 'qc_required' | 'qc_status' | 'qty_rejected'>): string {
  if (!l.qc_required) return '';
  if (l.qc_status === 'pending') return 'Waiting for check';
  return l.qc_status === 'accepted' ? 'Accepted' : l.qc_status === 'rejected' ? 'Rejected' : `${trimZeros(l.qty_rejected)} rejected`;
}

/** The accepted and rejected amounts of each waiting line; an error text when they are more than waits. */
export function checkLines(lines: GrnLine[], rejected: Record<string, string | undefined>): { lines: { grn_line_id: string; accepted: string; rejected: string }[]; error: string } {
  const out: { grn_line_id: string; accepted: string; rejected: string }[] = [];
  for (const l of lines) {
    if (!dec(l.qty_pending || '0').gt(0)) continue;
    const bad = dec(rejected[l.id] || '0');
    if (bad.gt(dec(l.qty_pending))) return { lines: [], error: `${l.item_name}: only ${trimZeros(l.qty_pending)} wait for the check.` };
    out.push({ grn_line_id: l.id, accepted: dec(l.qty_pending).minus(bad).toString(), rejected: bad.toString() });
  }
  return { lines: out, error: '' };
}

/** A goods receipt: what came in, its quality check, and the way to its vendor bill. */
@Component({
  selector: 'erp-grn-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    DayPipe,
    MoneyPipe,
    QtyPipe,
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    DecimalInputComponent,
    DialogComponent,
    ErrorStateComponent,
    FactsComponent,
    FormFieldComponent,
    InputComponent,
    PageHeaderComponent,
    PrintButtonComponent,
    ProblemNoteComponent,
    SkeletonComponent,
  ],
  template: `
    @if (grn.error(); as err) {
      <erp-page-header title="Goods receipt" back="/purchase/grns" backLabel="Goods receipts" />
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (!grn.data()) {
      <erp-page-header title="Goods receipt" back="/purchase/grns" backLabel="Goods receipts" />
      <erp-card><erp-skeleton [lines]="6" height="24px" /></erp-card>
    } @else {
      @let g = grn.data()!;
      <erp-page-header [title]="g.doc_no" [subtitle]="g.vendor_name" back="/purchase/grns" backLabel="Goods receipts">
        <erp-badge header-badge [tone]="tone(g.status)">{{ label(g.status) }}</erp-badge>
        <erp-print-button doc="purchase.grn" [id]="g.id" />
        @if (g.status === 'posted') {
          @if (canPutAway) {<a erp-button routerLink="/warehouse/putaway" [queryParams]="{ grn_id: g.id }">Put away</a>}
          @if (canCancel && !anyBilled()) {<button erp-button variant="danger" type="button" data-cancel-grn (click)="askCancel()">Cancel receipt</button>}
          @if (waiting() && canCheck) {<button erp-button type="button" data-check-grn [variant]="toBill() ? 'secondary' : 'primary'" (click)="askCheck()">Quality check</button>}
          @if (toBill() && canBill) {<a erp-button variant="primary" data-bill-grn routerLink="/purchase/bills/new" [queryParams]="{ grn: g.id }">Enter vendor bill</a>}
        }
      </erp-page-header>

      <div class="kpis">
        <div><b>{{ g.total_value | money }}</b><span>Stock value</span></div>
        <div><b>{{ g.doc_date | day }}</b><span>Received on</span></div>
        <div [class.warn]="toBill() > 0" [class.good]="!toBill() && g.status === 'posted'"><b>{{ toBill() || 'None' }}</b><span>Lines not billed yet</span></div>
        @if (waiting()) {<div class="warn"><b>{{ waiting() }}</b><span>Lines waiting for a check</span></div>}
      </div>

      <div class="doc-split">
        <erp-card title="Items" [flush]="true">
          <div class="scroll">
            <table class="erp-table">
              <thead>
                <tr><th>Item</th><th class="num">Received</th><th class="num">Billed</th><th class="num">Unit cost</th><th class="num">Value</th>@if (checked()) {<th>Quality</th>}</tr>
              </thead>
              <tbody>
                @for (l of g.lines; track l.id) {
                  <tr>
                    <td><a [routerLink]="['/items', l.item_id]">{{ l.item_name }}</a></td>
                    <td class="num">{{ l.qty | qty }}</td>
                    <td class="num">{{ l.qty_billed | qty }}</td>
                    <td class="num">{{ l.unit_cost | money: 2 }}</td>
                    <td class="num">{{ l.value | money }}</td>
                    @if (checked()) {<td>@if (check(l); as t) {<erp-badge [tone]="tone(l.qc_status)">{{ t }}</erp-badge>}</td>}
                  </tr>
                }
              </tbody>
            </table>
          </div>
        </erp-card>
        <erp-card title="Details">
          <erp-facts [facts]="facts()" />
          <a class="more text-link" [routerLink]="['/purchase/orders', g.purchase_order_id]">Open order {{ g.purchase_order_no }}</a>
        </erp-card>
      </div>
    }

    <erp-dialog title="Quality check" [(visible)]="checkOpen" [side]="true" width="560px">
      <erp-problem-note [problem]="submit.problem()" />
      <p class="muted">Type how many are rejected. The rest is accepted and can be billed and used.</p>
      <table class="erp-table">
        <thead><tr><th>Item</th><th class="num">Waiting</th><th class="num">Rejected</th></tr></thead>
        <tbody>
          @for (l of pending(); track l.id) {
            <tr>
              <td>{{ l.item_name }}</td>
              <td class="num">{{ l.qty_pending | qty }}</td>
              <td class="cell"><erp-decimal-input [compact]="true" [value]="rejected()[l.id] ?? ''" (valueChange)="reject(l.id, $event)" [precision]="6" [ariaLabel]="'Rejected, ' + l.item_name" /></td>
            </tr>
          }
        </tbody>
      </table>
      <erp-form-field label="Note" [error]="submit.errors()['lines']"><erp-input [(value)]="reason" placeholder="Broken seals" ariaLabel="Quality note" /></erp-form-field>
      <div dialog-footer>
        <button erp-button type="button" (click)="checkOpen.set(false)">Go back</button>
        <button erp-button variant="primary" type="button" data-save-check [loading]="submit.saving()" (click)="saveCheck()">Save check</button>
      </div>
    </erp-dialog>

    <erp-dialog title="Cancel this receipt?" [(visible)]="cancelOpen">
      <erp-problem-note [problem]="submit.problem()" />
      <p>The goods leave stock again and the order waits for them. This cannot be undone.</p>
      <erp-form-field label="Reason" [required]="true" [error]="submit.errors()['reason']"><erp-input [(value)]="reason" ariaLabel="Reason" /></erp-form-field>
      <erp-form-field label="Cancel on"><erp-input type="date" [(value)]="date" ariaLabel="Cancel date" /></erp-form-field>
      <div dialog-footer>
        <button erp-button type="button" (click)="cancelOpen.set(false)">Go back</button>
        <button erp-button variant="danger" type="button" data-confirm-cancel [loading]="submit.saving()" (click)="cancel()">Cancel receipt</button>
      </div>
    </erp-dialog>
  `,
  styles: `
    .scroll {
      overflow-x: auto;
    }
    .cell {
      width: 140px;
    }
    .more {
      display: inline-block;
      margin-block-start: var(--sp-3);
    }
    erp-form-field {
      display: block;
      margin-block-start: var(--sp-3);
    }
  `,
})
export class GrnPage {
  private readonly api = inject(PurchaseApi);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);

  readonly id = input.required<string>();

  protected readonly canBill = this.auth.can('purchase.bill.create');
  protected readonly canCancel = this.auth.can('purchase.grn.cancel');
  protected readonly canCheck = this.auth.can('purchase.grn.approve');
  /** Warehouse screens: make putaway tasks for the received goods. */
  protected readonly canPutAway = this.auth.can('wms.task.create');
  protected readonly tone = statusTone;
  protected readonly label = statusLabel;
  protected readonly check = checkText;

  protected readonly grn = loadState<Grn>();
  private readonly places = warehouseNames();
  private readonly lines = computed(() => this.grn.data()?.lines ?? []);
  protected readonly pending = computed(() => this.lines().filter((l) => dec(l.qty_pending || '0').gt(0)));
  protected readonly waiting = computed(() => (this.grn.data()?.status === 'posted' ? this.pending().length : 0));
  protected readonly checked = computed(() => this.lines().some((l) => l.qc_required));
  protected readonly toBill = computed(() =>
    this.grn.data()?.status === 'posted' ? this.lines().filter((l) => dec(l.qty).minus(sum([l.qty_billed, l.qty_rejected || '0', l.qty_pending || '0'])).gt(0)).length : 0,
  );
  protected readonly anyBilled = computed(() => this.lines().some((l) => dec(l.qty_billed).gt(0)));
  protected readonly facts = computed<[string, string][]>(() => {
    const g = this.grn.data();
    if (!g) return [];
    return [
      ['Warehouse', this.places()[g.warehouse_id] ?? ''],
      ['Delivery note', g.vendor_ref ?? ''],
      ...(g.order_status ? [['Order status', statusLabel(g.order_status)] as [string, string]] : []),
    ];
  });

  protected readonly submit = submitState();
  protected readonly checkOpen = signal(false);
  protected readonly cancelOpen = signal(false);
  protected readonly rejected = signal<Record<string, string | undefined>>({});
  protected readonly reason = signal('');
  protected readonly date = signal(today());

  constructor() {
    effect(() => {
      this.id();
      this.load();
    });
  }

  protected load(): void {
    this.grn.run(this.api.grn(this.id()));
  }

  protected reject(id: string, v: string): void {
    this.rejected.update((r) => ({ ...r, [id]: v }));
  }

  protected askCheck(): void {
    this.submit.reset();
    this.rejected.set({});
    this.reason.set('');
    this.checkOpen.set(true);
  }

  protected saveCheck(): void {
    const r = checkLines(this.lines(), this.rejected());
    if (!this.submit.check(r.error ? { lines: r.error } : {})) return;
    this.submit.run(
      (key) => this.api.checkGrn(this.id(), { doc_date: today(), reason: opt(this.reason()), lines: r.lines }, key),
      () => {
        this.checkOpen.set(false);
        this.toast.success('Quality check saved');
        this.load();
      },
    );
  }

  protected askCancel(): void {
    this.submit.reset();
    this.reason.set('');
    this.cancelOpen.set(true);
  }

  protected cancel(): void {
    if (!this.submit.check(this.reason().trim() ? {} : { reason: 'Say why it is cancelled.' })) return;
    this.submit.run(
      () => this.api.cancelGrn(this.id(), this.reason().trim(), this.date()),
      () => {
        this.cancelOpen.set(false);
        this.toast.success('Receipt cancelled', 'The goods are out of stock again.');
        this.load();
      },
    );
  }
}
