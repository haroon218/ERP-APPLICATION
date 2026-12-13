import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { switchMap } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { LookupApi, Uom } from '../../shared/data/lookup.api';
import { ButtonComponent, DecimalInputComponent, FormFieldComponent, SelectComponent } from '../../shared/ui';
import { dec, formatMoney } from '../../shared/util/decimal';
import { trimZeros } from '../../shared/util/doc-lines';
import { ItemDetail, ItemUomInput, ItemUomRow, ItemsApi } from './items.api';

/** Units an item may take besides its base unit: not the base unit and not one it already has. */
export function unitChoices(all: Uom[], base: string, rows: ItemUomRow[]): { value: string; label: string }[] {
  const taken = new Set([base, ...rows.map((r) => r.uom)]);
  return all.filter((u) => !taken.has(u.code)).map((u) => ({ value: u.code, label: u.name ? `${u.name} (${u.code})` : u.code }));
}

/** Why the new unit cannot be added yet; null when it can. */
export function unitProblem(v: { uom: string | null; factor: string }): string | null {
  if (!v.uom) return 'Choose the unit.';
  if (!v.factor || !dec(v.factor).gt(0)) return 'Say how many base units one of it holds.';
  return null;
}

/** PUT body for a new unit; an empty price is left out (the base price times the factor applies). */
export function unitBody(v: { uom: string; factor: string; buy: boolean; sell: boolean; price: string }): ItemUomInput {
  const body: ItemUomInput = { uom: v.uom, factor: v.factor, purchase_default: v.buy, sales_default: v.sell };
  if (v.price && dec(v.price).gt(0)) body.sale_price = v.price;
  return body;
}

/** "1 bag = 25 kg". */
export function unitText(r: Pick<ItemUomRow, 'uom' | 'factor'>, base: string): string {
  return `1 ${r.uom} = ${trimZeros(r.factor)} ${base}`;
}

/**
 * The item's other units (Scenario 2: Bag = 25 kg, bought in bags and sold by the kg). Each row says
 * what one of it holds in the base unit, whether purchases or sales start in it, and its own price.
 * Saving a unit changes the item's version, so the card hands the reloaded item back to the form.
 */
@Component({
  selector: 'erp-item-units',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonComponent, DecimalInputComponent, FormFieldComponent, SelectComponent],
  template: `
    @if (rows().length) {
      <table class="erp-table" aria-label="Other units">
        <thead>
          <tr>
            <th>Unit</th>
            <th>Holds</th>
            <th>Buy in it</th>
            <th>Sell in it</th>
            <th class="num">Price</th>
            <th><span class="sr-only">Remove</span></th>
          </tr>
        </thead>
        <tbody>
          @for (r of rows(); track r.id) {
            <tr>
              <td><strong>{{ r.uom }}</strong></td>
              <td>{{ text(r) }}</td>
              <td>{{ r.purchase_default ? 'Yes, by default' : '' }}</td>
              <td>{{ r.sales_default ? 'Yes, by default' : '' }}</td>
              <td class="num">{{ priceOf(r) }}</td>
              <td class="act">
                @if (canEdit()) {
                  <button erp-button variant="ghost" size="sm" type="button" [disabled]="busy()" (click)="remove(r)" [attr.aria-label]="'Remove ' + r.uom">Remove</button>
                }
              </td>
            </tr>
          }
        </tbody>
      </table>
    } @else if (loaded()) {
      <p class="muted empty">No other units yet. Add the unit you buy or sell in, e.g. a bag of 25 {{ item().base_uom }}.</p>
    }

    @if (canEdit()) {
      <div class="add" role="group" aria-label="Add a unit">
        <erp-form-field label="Unit">
          <erp-select [options]="choices()" [value]="uom()" (valueChange)="uom.set($event)" ariaLabel="New unit" placeholder="Choose" />
        </erp-form-field>
        <erp-form-field [label]="'One of it holds (' + item().base_uom + ')'">
          <erp-decimal-input [value]="factor()" (valueChange)="factor.set($event)" [precision]="4" [suffix]="item().base_uom" ariaLabel="How many base units" />
        </erp-form-field>
        <erp-form-field label="Its own price" hint="Empty = price per base unit times the size.">
          <erp-decimal-input [value]="price()" (valueChange)="price.set($event)" [precision]="2" ariaLabel="Price of the unit" />
        </erp-form-field>
        <div class="flags">
          <label><input type="checkbox" [checked]="buy()" (change)="buy.set($any($event.target).checked)" /> Buy in this unit by default</label>
          <label><input type="checkbox" [checked]="sell()" (change)="sell.set($any($event.target).checked)" /> Sell in this unit by default</label>
        </div>
        <div class="go">
          <button erp-button type="button" [loading]="busy()" (click)="add()">Add unit</button>
        </div>
      </div>
      @if (problem(); as msg) {
        <p class="err" role="alert">{{ msg }}</p>
      }
      <p class="muted lock">A unit's size cannot change after the item has been bought or sold; add a new unit instead.</p>
    }
  `,
  styles: `
    .empty {
      margin: 0 0 var(--sp-3);
      font-size: 13px;
    }
    table {
      margin-bottom: var(--sp-4);
    }
    .act {
      text-align: right;
      width: 1%;
      white-space: nowrap;
    }
    .add {
      display: grid;
      grid-template-columns: minmax(150px, 1fr) minmax(170px, 1fr) minmax(150px, 1fr);
      gap: var(--sp-3) var(--sp-4);
      align-items: start;
    }
    .flags {
      grid-column: 1 / 3;
      display: flex;
      flex-wrap: wrap;
      gap: var(--sp-2) var(--sp-5);
      font-size: 13px;
    }
    .flags label {
      display: flex;
      gap: var(--sp-2);
      align-items: center;
      cursor: pointer;
    }
    .go {
      display: flex;
      justify-content: flex-end;
    }
    .err {
      color: var(--danger);
      font-size: 13px;
      margin: var(--sp-2) 0 0;
    }
    .lock {
      margin: var(--sp-3) 0 0;
      font-size: 12px;
    }
  `,
})
export class ItemUnitsComponent {
  private readonly api = inject(ItemsApi);
  private readonly lookups = inject(LookupApi);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);

  readonly item = input.required<ItemDetail>();
  /** The item after a unit change (its version moved on). */
  readonly changed = output<ItemDetail>();

  protected readonly rows = signal<ItemUomRow[]>([]);
  protected readonly loaded = signal(false);
  private readonly allUnits = signal<Uom[]>([]);
  protected readonly busy = signal(false);
  protected readonly problem = signal<string | null>(null);
  protected readonly canEdit = computed(() => this.auth.can('inventory.item.edit'));

  protected readonly uom = signal<string | null>(null);
  protected readonly factor = signal('');
  protected readonly price = signal('');
  protected readonly buy = signal(false);
  protected readonly sell = signal(false);

  protected readonly choices = computed(() => unitChoices(this.allUnits(), this.item().base_uom, this.rows()));

  constructor() {
    this.lookups.uoms().subscribe({ next: (u) => this.allUnits.set(u), error: () => undefined });
    queueMicrotask(() => this.load());
  }

  private load(): void {
    this.api.units(this.item().id).subscribe({
      next: (rows) => {
        this.rows.set(rows);
        this.loaded.set(true);
      },
      error: (e: unknown) => {
        this.loaded.set(true);
        this.toast.problem(toProblem(e));
      },
    });
  }

  protected text(r: ItemUomRow): string {
    return unitText(r, this.item().base_uom);
  }

  protected priceOf(r: ItemUomRow): string {
    if (r.sale_price && dec(r.sale_price).gt(0)) return formatMoney(r.sale_price);
    const base = this.item().sale_price;
    return base && dec(base).gt(0) ? `${formatMoney(dec(base).times(dec(r.factor)))} (from ${this.item().base_uom} price)` : '';
  }

  protected add(): void {
    const v = { uom: this.uom(), factor: this.factor() };
    const msg = unitProblem(v);
    this.problem.set(msg);
    if (msg || this.busy()) return;
    const id = this.item().id;
    this.busy.set(true);
    this.api
      .setUnit(id, unitBody({ uom: v.uom!, factor: v.factor, buy: this.buy(), sell: this.sell(), price: this.price() }))
      .pipe(
        switchMap((rows) => {
          this.rows.set(rows);
          return this.api.get(id);
        }),
      )
      .subscribe({
        next: (item) => {
          this.busy.set(false);
          this.toast.success('Unit added', unitText({ uom: v.uom!, factor: v.factor }, item.base_uom));
          this.uom.set(null);
          this.factor.set('');
          this.price.set('');
          this.buy.set(false);
          this.sell.set(false);
          this.changed.emit(item);
        },
        error: (e: unknown) => {
          this.busy.set(false);
          const p = toProblem(e);
          this.problem.set(p.detail ?? p.title);
        },
      });
  }

  protected remove(r: ItemUomRow): void {
    if (this.busy()) return;
    const id = this.item().id;
    this.busy.set(true);
    this.api
      .removeUnit(id, r.uom)
      .pipe(switchMap(() => this.api.get(id)))
      .subscribe({
        next: (item) => {
          this.busy.set(false);
          this.rows.update((rows) => rows.filter((x) => x.id !== r.id));
          this.toast.success('Unit removed', r.uom);
          this.changed.emit(item);
        },
        error: (e: unknown) => {
          this.busy.set(false);
          this.toast.problem(toProblem(e));
        },
      });
  }
}
