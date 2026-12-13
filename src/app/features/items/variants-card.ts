import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { AuthStore } from '../../core/auth/auth.store';
import { toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { ButtonComponent, CardComponent, DecimalInputComponent, FormFieldComponent, InputComponent } from '../../shared/ui';
import { formatMoney } from '../../shared/util/decimal';
import { ItemDetail, ItemsApi, VariantInput } from './items.api';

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
    .new {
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

  protected readonly rows = signal<ItemDetail[]>([]);
  protected readonly loaded = signal(false);
  protected readonly busy = signal(false);
  protected readonly sizes = signal('');
  protected readonly colours = signal('');
  protected readonly extra = signal<Record<string, { barcode?: string; price?: string }>>({});
  protected readonly canEdit = computed(() => this.auth.can('inventory.item.create'));
  protected readonly combos = computed(() => variantCombos(this.sizes(), this.colours()));

  constructor() {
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
      },
      error: (e: unknown) => {
        this.busy.set(false);
        this.toast.problem(toProblem(e));
      },
    });
  }
}
