import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { catchError, forkJoin, map, of, switchMap } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { toProblem } from '../../core/errors/problem';
import { LookupApi } from '../../shared/data/lookup.api';
import { QtyPipe } from '../../shared/pipes/format.pipes';
import {
  ButtonComponent,
  CardComponent,
  DecimalInputComponent,
  EmptyStateComponent,
  FormActionsComponent,
  FormFieldComponent,
  InputComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SelectComponent,
  SkeletonComponent,
} from '../../shared/ui';
import { opt } from '../../shared/util/body';
import { rfc3339 } from '../../shared/util/dates';
import { dec, toFixed, toQtyString } from '../../shared/util/decimal';
import { trimZeros } from '../../shared/util/doc-lines';
import { hasId } from '../../shared/util/ids';
import { today } from '../../shared/util/load';
import { submitState } from '../../shared/util/submit';
import { GrnLine, PurchaseApi } from '../purchase/purchase.api';
import { BinQty, QcLineRequest, ReceiptRow, WmsApi, WmsItems, WmsWarehouse } from './wms.api';

/** Goods waiting for a check: a goods receipt line, or stock lying in a quality check bin. */
export interface QcRow {
  key: string;
  grn_line_id: string;
  item_id: string;
  lot_id: string;
  bin_id: string;
  bin_code: string;
  waiting: string;
  /** Second units per base unit, for dual-unit stock that did not come from a receipt. */
  perQty2: string;
  rejected: string;
  held: string;
  reason: string;
  /** Serial numbers of the waiting units of a receipt line, and the ones ticked as rejected. */
  serials?: string[];
  bad?: string[];
}

/** The inspection lines: what is not rejected or held is accepted. Rows left out are not decided. */
export function qcLines(rows: QcRow[], names: (id: string) => string): { lines: QcLineRequest[]; error: string } {
  const lines: QcLineRequest[] = [];
  for (const r of rows) {
    const bad = r.serials?.length ? dec(r.bad?.length ?? 0) : dec(r.rejected || '0');
    const held = dec(r.held || '0');
    const ok = dec(r.waiting).minus(bad).minus(held);
    const name = names(r.item_id);
    if (ok.lt(0)) return { lines: [], error: `${name}: more is rejected and held than waits for the check.` };
    if (bad.gt(0) && !r.reason.trim()) return { lines: [], error: `${name}: say why it is rejected.` };
    if (held.gt(0) && !r.lot_id) return { lines: [], error: `${name}: only goods with a lot number can be held. Accept or reject it.` };
    lines.push({
      grn_line_id: r.grn_line_id || undefined,
      item_id: r.item_id,
      lot_id: r.lot_id || undefined,
      bin_id: r.bin_id || undefined,
      accepted: toQtyString(ok),
      rejected: toQtyString(bad),
      rejected_serials: r.bad?.length ? r.bad : undefined,
      quarantined: toQtyString(held),
      qty2_per_qty: !r.grn_line_id && dec(r.perQty2 || '0').gt(0) ? r.perQty2 : undefined,
      reason: opt(r.reason),
    });
  }
  return { lines, error: '' };
}

const blank = { rejected: '', held: '', reason: '' };

function binRow(c: BinQty): QcRow {
  return {
    ...blank,
    key: `${c.bin_id}/${c.item_id}/${c.lot_id}`,
    grn_line_id: '',
    item_id: c.item_id,
    lot_id: hasId(c.lot_id) ? c.lot_id : '',
    bin_id: c.bin_id,
    bin_code: c.bin_code,
    waiting: trimZeros(c.qty),
    perQty2: dec(c.qty2 || '0').gt(0) ? toFixed(dec(c.qty2).div(dec(c.qty)), 6) : '',
  };
}

/** The undecided lines of a receipt, with the check bin that holds all of the line, if one does. */
export function receiptRows(lines: Pick<GrnLine, 'id' | 'item_id' | 'lot_id' | 'qty_pending' | 'serials'>[], stock: BinQty[]): QcRow[] {
  return lines
    .filter((l) => dec(l.qty_pending || '0').gt(0))
    .map((l) => {
      const at = stock.find((c) => c.item_id === l.item_id && c.lot_id === l.lot_id && dec(c.qty).gte(dec(l.qty_pending)));
      return {
        ...blank,
        key: l.id,
        grn_line_id: l.id,
        item_id: l.item_id,
        lot_id: hasId(l.lot_id) ? l.lot_id : '',
        bin_id: at?.bin_id ?? '',
        bin_code: at?.bin_code ?? '',
        waiting: trimZeros(l.qty_pending),
        perQty2: '',
        serials: l.serials,
      };
    });
}

/** Quality check: accept, reject or hold goods that wait for an inspection. */
@Component({
  selector: 'erp-qc-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    QtyPipe,
    ButtonComponent,
    CardComponent,
    DecimalInputComponent,
    EmptyStateComponent,
    FormActionsComponent,
    FormFieldComponent,
    InputComponent,
    PageHeaderComponent,
    ProblemNoteComponent,
    SelectComponent,
    SkeletonComponent,
  ],
  template: `
    <erp-page-header title="Quality check" subtitle="Accept, reject or hold goods before they are stored">
      <erp-select [options]="wh.options()" [value]="wh.id()" (valueChange)="wh.choose($event)" ariaLabel="Warehouse" placeholder="Warehouse" />
    </erp-page-header>
    <div class="doc-stack">
      @if (result(); as r) {
        <div class="note note-info" data-qc-saved>
          Quality check {{ r.doc_no }} is posted. Accepted goods are ready to be put away.
          @for (id of r.returns; track id) {<a [routerLink]="['/purchase/returns', id]" data-qc-return> Rejected goods are on this purchase return.</a>}
        </div>
      }
      <erp-problem-note [problem]="submit.problem()" />
      <erp-card>
        <div class="doc-head">
          <erp-form-field label="Check" hint="Goods of one receipt, or what lies in the quality check bin">
            <erp-select [options]="sources()" [value]="source()" (valueChange)="choose($event)" placeholder="Quality check bin" ariaLabel="What to check" />
          </erp-form-field>
          <erp-form-field label="Date"><erp-input type="date" [(value)]="date" ariaLabel="Date" /></erp-form-field>
          <erp-form-field label="Note"><erp-input [(value)]="notes" ariaLabel="Note" /></erp-form-field>
        </div>
      </erp-card>
      <erp-card title="Waiting for a check" [flush]="true">
        @if (loading()) {
          <div class="pad"><erp-skeleton [lines]="4" height="24px" /></div>
        } @else if (!rows().length) {
          <erp-empty-state title="Nothing waits for a check" [message]="source() ? 'Every line of this receipt is decided.' : 'Goods come here when a receipt is saved with a quality check. Choose the receipt above if its goods are still at the dock.'" />
        } @else {
          <div class="scroll">
            <table class="erp-table" data-qc-rows>
              <thead><tr><th>Item</th><th>Bin</th><th class="num">Waiting</th><th class="num">Reject</th><th class="num">Hold</th><th class="num">Accept</th><th>Reason</th></tr></thead>
              <tbody>
                @for (r of rows(); track r.key; let i = $index) {
                  <tr>
                    <td>{{ name(r.item_id) }}@if (r.lot_id) {<div class="small">Lot {{ lots()[r.lot_id] }}</div>}</td>
                    <td>{{ r.bin_code || 'No bin' }}</td>
                    <td class="num">{{ r.waiting | qty }}</td>
                    <td class="num">
                      @if (r.serials?.length) {
                        <div class="ticks">@for (n of r.serials; track n) {<label><input type="checkbox" [checked]="r.bad?.includes(n)" (change)="tick(i, n)" [attr.aria-label]="'Reject ' + n" /> {{ n }}</label>}</div>
                      } @else {
                        <erp-decimal-input [compact]="true" [precision]="6" [value]="r.rejected" (valueChange)="patch(i, { rejected: $event })" [ariaLabel]="'Reject ' + name(r.item_id)" />
                      }
                    </td>
                    <td class="num">@if (r.lot_id) {<erp-decimal-input [compact]="true" [precision]="6" [value]="r.held" (valueChange)="patch(i, { held: $event })" [ariaLabel]="'Hold ' + name(r.item_id)" />}</td>
                    <td class="num"><b [class.bad]="accepted(r).startsWith('-')">{{ accepted(r) | qty }}</b></td>
                    <td class="why">@if (r.rejected || r.held) {<erp-input [value]="r.reason" (valueChange)="patch(i, { reason: $event })" placeholder="Broken seal" [ariaLabel]="'Reason ' + name(r.item_id)" />}</td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        }
      </erp-card>
      @if (error()) {<div class="note note-danger">{{ error() }}</div>}
      @if (rows().length) {
        <erp-form-actions>
          <span form-info class="small">{{ source() ? 'Rejected goods go back to the vendor on a purchase return.' : 'Rejected goods are moved to damaged stock.' }}</span>
          <button erp-button variant="primary" type="button" data-save-qc [loading]="submit.saving()" (click)="save()">Post the check</button>
        </erp-form-actions>
      }
    </div>
  `,
  styles: `
    .scroll {
      overflow-x: auto;
    }
    .pad {
      padding: var(--sp-4);
    }
    .small {
      font-size: 12.5px;
      color: var(--text-muted);
    }
    .bad {
      color: var(--danger);
    }
    .ticks {
      display: grid;
      justify-items: start;
    }
    .ticks label {
      display: inline-flex;
      align-items: center;
      gap: var(--sp-2);
      min-height: 36px;
    }
    .why {
      min-width: 170px;
    }
  `,
})
export class QcPage {
  private readonly api = inject(WmsApi);
  private readonly purchase = inject(PurchaseApi);
  private readonly lookups = inject(LookupApi);
  private readonly items = inject(WmsItems);
  private readonly auth = inject(AuthStore);
  protected readonly wh = inject(WmsWarehouse);

  /** `?grn=` starts with that goods receipt. */
  readonly grn = input<string>('');
  private readonly canReceipts = this.auth.can('purchase.grn.view') && this.auth.can('purchase.grn.approve');
  private readonly receipts = signal<ReceiptRow[]>([]);
  protected readonly sources = computed(() => [
    { value: '', label: 'Quality check bin' },
    ...this.receipts().filter((g) => g.warehouse_id === this.wh.id()).map((g) => ({ value: g.id, label: `${g.doc_no} · ${g.vendor_name}` })),
  ]);
  protected readonly source = signal('');
  protected readonly date = signal(today());
  protected readonly notes = signal('');
  protected readonly rows = signal<QcRow[]>([]);
  protected readonly lots = signal<Record<string, string>>({});
  protected readonly loading = signal(false);
  protected readonly error = signal('');
  protected readonly submit = submitState();
  protected readonly result = signal<{ doc_no: string; returns: string[] } | null>(null);

  constructor() {
    this.wh.load();
    if (this.canReceipts) this.api.recentReceipts().subscribe({ next: (g) => this.receipts.set(g), error: () => undefined });
    effect(() => {
      const wh = this.wh.id();
      const grn = this.grn();
      if (!wh) return;
      this.source.set(grn);
      this.load();
    });
  }

  protected name(id: string): string {
    return this.items.name(id) || 'Item';
  }

  protected accepted(r: QcRow): string {
    return dec(r.waiting).minus(dec(r.rejected || '0')).minus(dec(r.held || '0')).toString();
  }

  protected choose(id: string | null): void {
    this.source.set(id ?? '');
    this.result.set(null);
    this.load();
  }

  protected patch(i: number, change: Partial<QcRow>): void {
    this.error.set('');
    this.rows.update((rows) => rows.map((r, j) => (j === i ? { ...r, ...change } : r)));
  }

  /** Marks one unit of a serial item as rejected, or takes the mark away. */
  protected tick(i: number, serial: string): void {
    const now = this.rows()[i].bad ?? [];
    const bad = now.includes(serial) ? now.filter((s) => s !== serial) : [...now, serial];
    this.patch(i, { bad, rejected: bad.length ? String(bad.length) : '' });
  }

  /** Reads what waits: the bins say where it lies, a receipt says which vendor line it came in on. */
  private load(): void {
    const wh = this.wh.id();
    if (!wh) return;
    this.error.set('');
    this.rows.set([]);
    this.loading.set(true);
    const inBins = this.api.bins(wh).pipe(
      switchMap((bins) => {
        const qc = bins.filter((b) => b.bin_type === 'qc');
        return qc.length ? forkJoin(qc.map((b) => this.api.scanBin(wh, b.code))) : of([]);
      }),
      map((scans) => scans.flatMap((s) => s.contents).filter((c) => c.state === 'qc' && dec(c.qty).gt(0))),
      catchError(() => of([] as BinQty[])),
    );
    const receipt = this.source();
    forkJoin({ stock: inBins, grn: receipt ? this.purchase.grn(receipt) : of(null) }).subscribe({
      next: ({ stock, grn }) => {
        this.loading.set(false);
        this.rows.set(grn ? receiptRows(grn.lines, stock) : stock.map(binRow));
        this.items.need(this.rows().map((r) => r.item_id));
        this.nameLots();
      },
      error: (e: unknown) => {
        this.loading.set(false);
        this.error.set(toProblem(e).detail ?? 'Could not be loaded.');
      },
    });
  }

  private nameLots(): void {
    const ids = [...new Set(this.rows().filter((r) => r.lot_id).map((r) => r.item_id))];
    if (!ids.length) return;
    forkJoin(ids.map((id) => this.lookups.itemLots(id).pipe(catchError(() => of([]))))).subscribe((l) =>
      this.lots.set(Object.fromEntries(l.flat().map((x) => [x.lot_id, x.lot_no]))),
    );
  }

  protected save(): void {
    const wh = this.wh.id();
    if (!wh) return;
    const { lines, error } = qcLines(this.rows(), (id) => this.name(id));
    this.error.set(error);
    if (error || !lines.length) return;
    const grn = this.source();
    this.submit.run(
      (key) =>
        this.api.inspect({ warehouse_id: wh, date: rfc3339(this.date()) || undefined, source_type: grn ? 'purchase.grn' : undefined, source_id: grn || undefined, notes: opt(this.notes()), lines }, key),
      (res) => {
        this.result.set({ doc_no: res.doc_no, returns: res.purchase_returns ?? [] });
        this.notes.set('');
        this.load();
      },
    );
  }
}
