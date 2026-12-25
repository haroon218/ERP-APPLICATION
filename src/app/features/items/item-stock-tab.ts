import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { AuthStore } from '../../core/auth/auth.store';
import { ToastService } from '../../core/notify/toast.service';
import { DayPipe } from '../../shared/pipes/format.pipes';
import {
  BadgeComponent,
  ButtonComponent,
  CardComponent,
  DecimalInputComponent,
  DialogComponent,
  EmptyStateComponent,
  ErrorStateComponent,
  FormFieldComponent,
  InputComponent,
  ProblemNoteComponent,
  SelectComponent,
  SkeletonComponent,
} from '../../shared/ui';
import { rfc3339 } from '../../shared/util/dates';
import { HIDDEN, dec, formatMoney, formatQty, sum } from '../../shared/util/decimal';
import { trimZeros } from '../../shared/util/doc-lines';
import { hasId } from '../../shared/util/ids';
import { loadState, today } from '../../shared/util/load';
import { statusLabel } from '../../shared/util/status';
import { submitState } from '../../shared/util/submit';
import { ItemDetail, ItemsApi, LotStatus, StockDetailRow, StockMove } from './items.api';

/** What a stock state means to the reader; available stock needs no words. */
export function stateText(state: string): string {
  return { available: '', qc: 'Being checked', damaged: 'Damaged', reserved: 'Reserved', in_transit: 'On the way', quarantine: 'On hold' }[state] ?? statusLabel(state);
}

/** On hand and value of all rows. Value is empty when costs are hidden (all zero while there is stock). */
export function stockTotals(rows: StockDetailRow[]): { qty: string; reserved: string; value: string } {
  return { qty: trimZeros(sum(rows.map((r) => r.qty)).toFixed(6)), reserved: trimZeros(sum(rows.map((r) => r.reserved)).toFixed(6)), value: sum(rows.map((r) => r.value)).toFixed(4) };
}

const MOVE_NAME: Record<string, string> = {
  purchase: 'Bought',
  purchase_return: 'Returned to vendor',
  sale: 'Sold',
  sale_return: 'Returned by customer',
  adjust_in: 'Added by adjustment',
  adjust_out: 'Taken out by adjustment',
  transfer_in: 'Transfer in',
  transfer_out: 'Transfer out',
  consume: 'Used to make another item',
  produce: 'Made',
  waste: 'Waste',
  approval_out: 'Sent on approval',
  approval_in: 'Back from approval',
  opening: 'Opening stock',
  revalue: 'Cost changed',
  weight_variance: 'Weight corrected',
  bin_move: 'Moved to another bin',
  state_change: 'Stock state changed',
};

/** Name of a stock move, e.g. "Sold". */
export const moveName = (type: string): string => MOVE_NAME[type] ?? statusLabel(type);

/** Item → Stock: where it is, its batches (hold, release, strength, re-weigh) and the latest moves. */
@Component({
  selector: 'erp-item-stock-tab',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DayPipe,
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    DecimalInputComponent,
    DialogComponent,
    EmptyStateComponent,
    ErrorStateComponent,
    FormFieldComponent,
    InputComponent,
    ProblemNoteComponent,
    SelectComponent,
    SkeletonComponent,
  ],
  template: `
    <erp-card title="Where it is" [flush]="true">
      @if (stock.error(); as e) {
        <erp-error-state [problem]="e" (retry)="load()" />
      } @else if (stock.data(); as rows) {
        @if (rows.length) {
          <div class="scroll">
            <table class="erp-table" data-item-stock>
              <thead>
                <tr>
                  <th>Warehouse</th>
                  @if (byLot()) {<th>Batch</th><th>Expires</th>}
                  <th class="num">On hand</th><th class="num">Promised</th><th class="num">Value</th><th></th>
                </tr>
              </thead>
              <tbody>
                @for (r of rows; track $index) {
                  <tr>
                    <td>{{ r.warehouse }} @if (stateText(r.state); as t) {<erp-badge tone="warning">{{ t }}</erp-badge>}</td>
                    @if (byLot()) {<td>{{ r.lot_no }} @if (held()[r.lot_id]; as h) {<erp-badge tone="danger">{{ h }}</erp-badge>}</td><td>{{ r.expiry_date | day }}</td>}
                    <td class="num">{{ r.display || qty(r.qty) }}</td>
                    <td class="num">{{ zero(r.reserved) ? '' : qty(r.reserved) }}</td>
                    <td class="num">{{ money(r.value) }}</td>
                    <td class="acts">
                      @if (canLot && hasId(r.lot_id)) {<button erp-button size="sm" type="button" data-lot (click)="openLot(r)">Batch</button>}
                      @if (canWeigh && item().track_mode === 'dual' && r.state === 'available') {<button erp-button size="sm" type="button" data-weigh (click)="openWeigh(r)">Re-weigh</button>}
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        } @else {
          <erp-empty-state title="None in stock" message="Buy it or enter opening stock; what comes in shows here by warehouse." />
        }
      } @else {
        <div class="pad"><erp-skeleton [lines]="3" height="24px" /></div>
      }
    </erp-card>

    <erp-card title="Latest moves" [flush]="true">
      @if (moves.data(); as list) {
        @if (list.length) {
          <div class="scroll">
            <table class="erp-table">
              <thead><tr><th>Date</th><th>What happened</th><th class="num">Quantity</th><th class="num">Unit cost</th><th class="num">Left after</th></tr></thead>
              <tbody>
                @for (m of list; track m.id) {
                  <tr><td>{{ m.move_date | day }}</td><td>{{ moveName(m.move_type) }}</td><td class="num" [class.neg]="below(m.qty)">{{ qty(m.qty) }}</td><td class="num">{{ zero(m.unit_cost) ? '' : money(m.unit_cost) }}</td><td class="num">{{ qty(m.balance) }}</td></tr>
                }
              </tbody>
            </table>
          </div>
        } @else {
          <erp-empty-state title="No moves yet" message="Every purchase, sale and adjustment of the item is listed here." />
        }
      } @else if (moves.error(); as e) {
        <erp-error-state [problem]="e" (retry)="load()" />
      } @else {
        <div class="pad"><erp-skeleton [lines]="3" height="24px" /></div>
      }
    </erp-card>

    <erp-dialog [title]="'Batch ' + (row()?.lot_no ?? '')" [(visible)]="lotOpen" [side]="true" width="420px">
      <div class="fields">
        <erp-problem-note [problem]="submit.problem()" />
        <erp-form-field label="This batch is" hint="Stock on hold or blocked is left out of every sale until it is released.">
          <erp-select [options]="lotStates" [(value)]="lotStatus" ariaLabel="Batch status" />
        </erp-form-field>
        <erp-form-field label="Reason"><erp-input [(value)]="reason" ariaLabel="Reason" placeholder="Supplier recall, waiting for the lab" /></erp-form-field>
        @if (canPotency) {
          <erp-form-field label="Strength %" hint="Active ingredient from the certificate or the lab. Empty = leave as it is.">
            <erp-decimal-input [(value)]="potency" [precision]="4" suffix="%" ariaLabel="Strength" />
          </erp-form-field>
        }
      </div>
      <div dialog-footer>
        <button erp-button type="button" (click)="lotOpen.set(false)">Cancel</button>
        <button erp-button variant="primary" type="button" data-save-lot [loading]="submit.saving()" (click)="saveLot()">Save</button>
      </div>
    </erp-dialog>

    <erp-dialog title="Re-weigh" [(visible)]="weighOpen" [side]="true" width="420px">
      <div class="fields">
        <erp-problem-note [problem]="submit.problem()" />
        <p class="muted">{{ row()?.warehouse }}: the books say {{ row()?.display }}. Weigh all of it and enter what the scale shows; the difference is posted as weight variance.</p>
        <erp-form-field label="Total weight now" [required]="true"><erp-decimal-input [(value)]="weight" [precision]="4" ariaLabel="Total weight now" /></erp-form-field>
        <erp-form-field label="Weighed on"><erp-input type="date" [(value)]="date" ariaLabel="Weighed on" /></erp-form-field>
        <erp-form-field label="Note"><erp-input [(value)]="reason" ariaLabel="Note" /></erp-form-field>
      </div>
      <div dialog-footer>
        <button erp-button type="button" (click)="weighOpen.set(false)">Cancel</button>
        <button erp-button variant="primary" type="button" data-save-weight [disabled]="weight() === ''" [loading]="submit.saving()" (click)="saveWeight()">Correct weight</button>
      </div>
    </erp-dialog>
  `,
  styles: `
    :host {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      gap: var(--sp-4);
    }
    .scroll {
      overflow-x: auto;
    }
    .pad {
      padding: var(--sp-4);
    }
    .acts {
      text-align: end;
      white-space: nowrap;
    }
    .acts button + button {
      margin-inline-start: var(--sp-2);
    }
    .neg {
      color: var(--danger);
    }
    .fields {
      display: grid;
      gap: var(--sp-4);
    }
    p {
      margin: 0;
    }
  `,
})
export class ItemStockTabComponent {
  private readonly api = inject(ItemsApi);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);

  readonly item = input.required<ItemDetail>();
  /** Stock changed here: the page reloads its totals. */
  readonly changed = output<void>();

  protected readonly canLot = this.auth.can('inventory.lot.edit');
  protected readonly canWeigh = this.auth.can('inventory.adjustment.create');
  protected readonly canPotency = this.canLot && this.auth.can('mfg.bom.view');
  protected readonly stateText = stateText;
  protected readonly moveName = moveName;
  private readonly seeCost = this.auth.can('inventory.cost.view');
  protected readonly money = (v: string): string => (this.seeCost ? formatMoney(v) : HIDDEN);
  protected readonly hasId = hasId;
  protected readonly qty = (v: string): string => formatQty(v);
  protected readonly zero = (v: string | null): boolean => dec(v).eq(0);
  protected readonly below = (v: string): boolean => dec(v).lt(0);

  protected readonly stock = loadState<StockDetailRow[]>();
  protected readonly moves = loadState<StockMove[]>();
  protected readonly byLot = computed(() => (this.stock.data() ?? []).some((r) => hasId(r.lot_id)));

  protected readonly lotStates: { value: LotStatus; label: string }[] = [
    { value: 'ok', label: 'Good to sell' },
    { value: 'quarantine', label: 'On hold (being checked)' },
    { value: 'blocked', label: 'Blocked (do not sell)' },
  ];
  /** The API does not say a batch's status, so the page shows only what was set here. */
  protected readonly held = signal<Record<string, string>>({});
  protected readonly row = signal<StockDetailRow | null>(null);
  protected readonly lotOpen = signal(false);
  protected readonly weighOpen = signal(false);
  protected readonly lotStatus = signal<LotStatus | null>('quarantine');
  protected readonly reason = signal('');
  protected readonly potency = signal('');
  protected readonly weight = signal('');
  protected readonly date = signal(today());
  protected readonly submit = submitState();

  constructor() {
    effect(() => {
      this.item().id;
      untracked(() => this.load());
    });
  }

  protected load(): void {
    const id = this.item().id;
    this.stock.run(this.api.stockDetail(id));
    this.moves.run(this.api.latestMoves(id));
  }

  private open(r: StockDetailRow): void {
    this.row.set(r);
    this.reason.set('');
    this.potency.set('');
    this.weight.set('');
    this.submit.reset();
  }

  protected openLot(r: StockDetailRow): void {
    this.open(r);
    this.lotStatus.set(this.held()[r.lot_id] ? 'ok' : 'quarantine');
    this.lotOpen.set(true);
  }

  protected openWeigh(r: StockDetailRow): void {
    this.open(r);
    this.weighOpen.set(true);
  }

  protected saveLot(): void {
    const r = this.row();
    const status = this.lotStatus();
    if (!r || !status) return;
    this.submit.run(
      () => this.api.saveLot(r.lot_id, status, this.reason().trim(), this.potency()),
      () => {
        this.lotOpen.set(false);
        this.held.update((h) => ({ ...h, [r.lot_id]: status === 'ok' ? '' : status === 'blocked' ? 'Blocked' : 'On hold' }));
        this.toast.success(`Batch ${r.lot_no}`, this.lotStates.find((s) => s.value === status)!.label);
      },
    );
  }

  protected saveWeight(): void {
    const r = this.row();
    if (!r) return;
    this.submit.run(
      (key) =>
        this.api.correctWeight(
          {
            warehouse_id: r.warehouse_id,
            item_id: this.item().id,
            ...(hasId(r.lot_id) ? { lot_id: r.lot_id } : {}),
            date: rfc3339(this.date()),
            actual_weight: this.weight(),
            ...(this.reason().trim() ? { note: this.reason().trim() } : {}),
          },
          key,
        ),
      (w) => {
        this.weighOpen.set(false);
        this.toast.success('Weight corrected', `${formatQty(w.expected)} → ${formatQty(w.actual)}`);
        this.load();
        this.changed.emit();
      },
    );
  }
}
