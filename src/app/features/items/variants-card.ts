import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { AuthStore } from '../../core/auth/auth.store';
import { toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { ButtonComponent, CardComponent, DecimalInputComponent, FormFieldComponent, InputComponent } from '../../shared/ui';
import { formatMoney, formatQty } from '../../shared/util/decimal';
import { ItemDetail, ItemsApi, VariantGrid, VariantInput } from './items.api';

/** "S, M , L,," -> ["S", "M", "L"]: comma separated, trimmed, repeats dropped. */
export function axisValues(text: string): string[] {
  return [...new Set(text.split(',').map((v) => v.trim()).filter(Boolean))];
}

/** Every size × colour combination, sizes first (the server keys overrides by "S/Black"). */
export function variantCombos(sizes: string, colours: string): string[][] {
  const axes = [axisValues(sizes), axisValues(colours)].filter((a) => a.length);
  if (!axes.length) return [];
  return axes.reduce<string[][]>((out, vals) => out.flatMap((p) => vals.map((v) => [...p, v])), [[]]);
}

/** POST body: the axes that have values, plus a barcode or price for the combinations that set one. */
export function variantBody(sizes: string, colours: string, extra: Record<string, { barcode?: string; price?: string }>): VariantInput {
  const axes = [
    { attribute: 'size', values: axisValues(sizes) },
    { attribute: 'colour', values: axisValues(colours) },
  ].filter((a) => a.values.length);
  const overrides: VariantInput['overrides'] = {};
  for (const combo of variantCombos(sizes, colours)) {
    const key = combo.join('/');
    const e = extra[key];
    if (!e) continue;
    const o: { barcode?: string; sale_price?: string } = {};
    if (e.barcode?.trim()) o.barcode = e.barcode.trim();
    if (e.price) o.sale_price = e.price;
    if (o.barcode || o.sale_price) overrides[key] = o;
  }
  return { axes, overrides };
}

/** The grid cell of a row and column, or null when that combination was not made. */
export function gridCell(g: VariantGrid | null, row: string, col: string): VariantGrid['cells'][number] | null {
  return g?.cells.find((c) => c.row === row && c.col === col) ?? null;
}

/**
 * Sizes and colours of an apparel or footwear item. Each combination becomes its own item (own code,
 * barcode, price and stock) under this one; running it again only adds the missing combinations.
 */
@Component({
  selector: 'erp-item-variants',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonComponent, CardComponent, DecimalInputComponent, FormFieldComponent, InputComponent],
  template: `
    <erp-card title="Sizes and colours">
      <div class="axes" data-season>
        <erp-form-field label="Season" hint="e.g. Summer 2027. Its variants take it; markdowns and sell-through go by it.">
          <erp-input [(value)]="season" ariaLabel="Season" placeholder="Summer 2027" />
        </erp-form-field>
        <erp-form-field label="Collection" hint="e.g. Eid, Winter basics.">
          <erp-input [(value)]="collection" ariaLabel="Collection" />
        </erp-form-field>
      </div>
      @if (canSave() && seasonChanged()) {
        <div class="go"><button erp-button type="button" data-save-season [loading]="busy()" (click)="saveSeason()">Save season and collection</button></div>
      }
      @if (grid(); as g) {
        @if (g.cells.length) {
          <table class="erp-table grid" aria-label="Stock by size and colour" data-grid>
            <thead>
              <tr>
                <th>{{ g.row_axis || 'Variant' }} × {{ g.col_axis || '' }}</th>
                @for (c of g.cols; track c) {<th class="num">{{ c || '—' }}</th>}
                <th class="num">Total</th>
              </tr>
            </thead>
            <tbody>
              @for (r of g.rows; track r; let i = $index) {
                <tr>
                  <th>{{ r }}</th>
                  @for (c of g.cols; track c) {
                    <td class="num" [title]="cell(r, c)?.code ?? ''">{{ cell(r, c) ? qty(cell(r, c)!.on_hand) : '·' }}</td>
                  }
                  <td class="num"><strong>{{ qty(g.row_totals?.[i] ?? '0') }}</strong></td>
                </tr>
              }
              <tr>
                <th>Total</th>
                @for (c of g.cols; track c; let j = $index) {<td class="num"><strong>{{ qty(g.col_totals?.[j] ?? '0') }}</strong></td>}
                <td class="num"><strong>{{ qty(g.total) }}</strong></td>
              </tr>
            </tbody>
          </table>
        }
      }
      @if (rows().length) {
        <table class="erp-table" aria-label="Variants">
          <thead>
            <tr><th>Code</th><th>Variant</th><th class="num">Price</th></tr>
          </thead>
          <tbody>
            @for (r of rows(); track r.id) {
              <tr><td><strong>{{ r.code }}</strong></td><td>{{ r.name }}</td><td class="num">{{ money(r.sale_price) }}</td></tr>
            }
          </tbody>
        </table>
        <p class="muted">Each variant has its own stock. Buy and sell the variant, not this item.</p>
      } @else if (loaded()) {
        <p class="muted">No variants yet. List the sizes and colours you stock, then make the variants.</p>
      }

      @if (canEdit()) {
        <div class="axes">
          <erp-form-field label="Sizes" hint="Comma separated, e.g. S, M, L, XL or 40, 41, 42.">
            <erp-input [(value)]="sizes" ariaLabel="Sizes" placeholder="S, M, L" />
          </erp-form-field>
          <erp-form-field label="Colours" hint="Comma separated. Leave empty if the item has one colour.">
            <erp-input [(value)]="colours" ariaLabel="Colours" placeholder="Black, White" />
          </erp-form-field>
        </div>
        @if (combos().length) {
          <table class="erp-table new" aria-label="Variants to make">
            <thead>
              <tr><th>New variant</th><th>Barcode</th><th class="num">Price</th></tr>
            </thead>
            <tbody>
              @for (c of combos(); track c.join('/')) {
                <tr>
                  <td>{{ c.join(' / ') }}</td>
                  <td><erp-input [compact]="true" [value]="extra()[c.join('/')]?.barcode ?? ''" (valueChange)="setExtra(c, 'barcode', $event)" [ariaLabel]="'Barcode ' + c.join(' / ')" /></td>
                  <td><erp-decimal-input [value]="extra()[c.join('/')]?.price ?? ''" (valueChange)="setExtra(c, 'price', $event)" [precision]="2" [placeholder]="item().sale_price" [ariaLabel]="'Price ' + c.join(' / ')" /></td>
                </tr>
              }
            </tbody>
          </table>
          <p class="muted">{{ combos().length }} combinations. An empty price uses this item's price; ones that already exist are skipped.</p>
        }
        <div class="go">
          <button erp-button type="button" [disabled]="!combos().length" [loading]="busy()" (click)="make()">Make variants</button>
        </div>
      }
    </erp-card>
  `,
  styles: `
    .axes {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: var(--sp-3) var(--sp-4);
      margin-top: var(--sp-3);
    }
    .new,
    .grid {
      margin-top: var(--sp-3);
    }
    .go {
      display: flex;
      justify-content: flex-end;
      margin-top: var(--sp-3);
    }
    p.muted {
      font-size: 13px;
      margin: var(--sp-2) 0 0;
    }
  `,
})
export class VariantsCardComponent {
  private readonly api = inject(ItemsApi);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);

  readonly item = input.required<ItemDetail>();
  /** The item after season or collection was saved (its version moved on). */
  readonly changed = output<ItemDetail>();

  protected readonly rows = signal<ItemDetail[]>([]);
  protected readonly loaded = signal(false);
  protected readonly busy = signal(false);
  protected readonly sizes = signal('');
  protected readonly colours = signal('');
  protected readonly extra = signal<Record<string, { barcode?: string; price?: string }>>({});
  protected readonly canEdit = computed(() => this.auth.can('inventory.item.create'));
  protected readonly canSave = computed(() => this.auth.can('inventory.item.edit'));
  protected readonly grid = signal<VariantGrid | null>(null);
  protected readonly season = signal('');
  protected readonly collection = signal('');
  protected readonly seasonChanged = computed(
    () => this.season().trim() !== (this.item().season ?? '') || this.collection().trim() !== (this.item().collection ?? ''),
  );
  protected readonly combos = computed(() => variantCombos(this.sizes(), this.colours()));

  constructor() {
    queueMicrotask(() => {
      this.season.set(this.item().season ?? '');
      this.collection.set(this.item().collection ?? '');
      this.loadGrid();
    });
    queueMicrotask(() =>
      this.api.variants(this.item().id).subscribe({
        next: (rows) => {
          this.rows.set(rows);
          this.loaded.set(true);
        },
        error: (e: unknown) => {
          this.loaded.set(true);
          this.toast.problem(toProblem(e));
        },
      }),
    );
  }

  protected money(v: string): string {
    return formatMoney(v);
  }

  protected qty(v: string): string {
    return formatQty(v);
  }

  protected cell(row: string, col: string): VariantGrid['cells'][number] | null {
    return gridCell(this.grid(), row, col);
  }

  private loadGrid(): void {
    this.api.variantGrid(this.item().id).subscribe({ next: (g) => this.grid.set(g), error: () => this.grid.set(null) });
  }

  protected saveSeason(): void {
    this.busy.set(true);
    this.api.update(this.item().id, { version: this.item().version, season: this.season().trim(), collection: this.collection().trim() }).subscribe({
      next: (it) => {
        this.busy.set(false);
        this.toast.success('Season and collection saved', 'Its variants have them too.');
        this.changed.emit(it);
      },
      error: (e: unknown) => {
        this.busy.set(false);
        this.toast.problem(toProblem(e));
      },
    });
  }

  protected setExtra(combo: string[], field: 'barcode' | 'price', v: string): void {
    const key = combo.join('/');
    this.extra.update((m) => ({ ...m, [key]: { ...m[key], [field]: v } }));
  }

  protected make(): void {
    this.busy.set(true);
    const before = this.rows().length;
    this.api.makeVariants(this.item().id, variantBody(this.sizes(), this.colours(), this.extra())).subscribe({
      next: (rows) => {
        this.busy.set(false);
        this.rows.set(rows);
        this.sizes.set('');
        this.colours.set('');
        this.extra.set({});
        this.toast.success(`${rows.length - before} variants made.`);
        this.loadGrid();
      },
      error: (e: unknown) => {
        this.busy.set(false);
        this.toast.problem(toProblem(e));
      },
    });
  }
}
