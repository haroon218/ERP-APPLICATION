import { ChangeDetectionStrategy, Component, computed, effect, inject, input, model, signal, untracked } from '@angular/core';
import { AuthStore } from '../../core/auth/auth.store';
import { LookupApi, PartyRef, partyDetail, partyLabel } from '../../shared/data/lookup.api';
import { AutocompleteComponent, DecimalInputComponent, DialogComponent, ErrorStateComponent, FormFieldComponent, InputComponent, SelectComponent } from '../../shared/ui';
import { dec, formatMoney, mul } from '../../shared/util/decimal';
import { loadState, today } from '../../shared/util/load';
import { ItemDetail, ItemPrice, ItemsApi } from './items.api';

const SOURCE: Record<string, string> = {
  customer_price_list: "From the customer's price list",
  group_price_list: "From the customer group's price list",
  default_price_list: 'From the standard price list',
  unit_price: "The unit's own price",
  item_price: "The item's own sale price",
};

/** Where a price came from, in words. */
export function priceSource(p: Pick<ItemPrice, 'source'>): string {
  return SOURCE[p.source] ?? (p.source ? p.source.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()) : '');
}

/** Item → Check price: what a customer pays for a quantity and unit on a day, and why. */
@Component({
  selector: 'erp-price-check',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AutocompleteComponent, DecimalInputComponent, DialogComponent, ErrorStateComponent, FormFieldComponent, InputComponent, SelectComponent],
  template: `
    <erp-dialog title="Check price" [(visible)]="visible" [side]="true" width="420px">
      <div class="fields" data-price-check>
        @if (canPickCustomer) {
          <erp-form-field label="Customer" hint="Empty = a walk-in customer.">
            <erp-autocomplete [search]="lookups.searchCustomers" [display]="partyLabel" [detail]="partyDetail" [(selected)]="customer" placeholder="Any customer" ariaLabel="Customer" />
          </erp-form-field>
        }
        <div class="two">
          <erp-form-field label="Quantity"><erp-decimal-input [(value)]="qty" [precision]="3" ariaLabel="Quantity" /></erp-form-field>
          <erp-form-field label="Unit"><erp-select [options]="units()" [(value)]="uom" ariaLabel="Unit" /></erp-form-field>
        </div>
        <erp-form-field label="On"><erp-input type="date" [(value)]="date" ariaLabel="Date" /></erp-form-field>
        @if (price.error(); as e) {
          <erp-error-state [problem]="e" (retry)="check()" />
        } @else if (price.data(); as p) {
          <div class="kpis" aria-live="polite">
            <div data-price><b>{{ money(p.unit_price) }}</b><span>One {{ unitName() }}</span></div>
            <div><b>{{ total() }}</b><span>For {{ qty() || '1' }}</span></div>
          </div>
          <p class="muted">{{ source(p) }}.@if (p.min_price) { Not sold below {{ money(p.min_price) }}.}</p>
        }
      </div>
    </erp-dialog>
  `,
  styles: `
    .fields {
      display: grid;
      gap: var(--sp-4);
    }
    .two {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: var(--sp-3);
    }
    .kpis,
    p {
      margin: 0;
    }
  `,
})
export class PriceCheckComponent {
  private readonly api = inject(ItemsApi);
  protected readonly lookups = inject(LookupApi);
  protected readonly canPickCustomer = inject(AuthStore).can('core.party.view');
  protected readonly partyLabel = partyLabel;
  protected readonly partyDetail = partyDetail;
  protected readonly money = formatMoney;
  protected readonly source = priceSource;

  readonly item = input.required<ItemDetail>();
  readonly visible = model(false);

  protected readonly customer = signal<PartyRef | null>(null);
  protected readonly qty = signal('1');
  protected readonly uom = signal<string | null>('');
  protected readonly date = signal(today());
  protected readonly price = loadState<ItemPrice>();
  protected readonly units = computed(() => [{ value: '', label: this.item().base_uom }, ...(this.item().uoms ?? []).map((u) => ({ value: u.uom_id, label: u.code }))]);
  protected readonly unitName = computed(() => this.units().find((u) => u.value === (this.uom() ?? ''))?.label ?? this.item().base_uom);
  protected readonly total = computed(() => (this.price.data() ? formatMoney(mul(this.price.data()!.unit_price, this.qty() || '1')) : ''));

  constructor() {
    effect((done) => {
      this.customer();
      this.qty();
      this.uom();
      this.date();
      if (!this.visible()) return;
      const timer = setTimeout(() => untracked(() => this.check()), 250);
      done(() => clearTimeout(timer));
    });
  }

  protected check(): void {
    const qty = this.qty() && dec(this.qty()).gt(0) ? this.qty() : '1';
    this.price.run(this.api.priceFor(this.item().id, { customer_id: this.customer()?.id, uom_id: this.uom(), qty, date: this.date() }));
  }
}
