import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { map } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ApiClient } from '../../core/http/api-client';
import { ToastService } from '../../core/notify/toast.service';
import { ItemRef, LookupApi, itemDetail, itemLabel } from '../../shared/data/lookup.api';
import {
  AutocompleteComponent,
  BadgeComponent,
  ButtonComponent,
  CardComponent,
  DecimalInputComponent,
  ErrorStateComponent,
  FormFieldComponent,
  InputComponent,
  PageHeaderComponent,
} from '../../shared/ui';
import { clean } from '../../shared/util/body';
import { formatMoney } from '../../shared/util/decimal';
import { trimZeros } from '../../shared/util/doc-lines';
import { PriceList, PriceRow, priceProblem } from './stock-setup';

/**
 * Stock → Price Lists (C5). A price list is a named set of selling prices. The default list applies to everyone;
 * another list applies to the customers (or the customer group) it is given to. An item that is not on a list
 * sells at its own sale price. A price "from quantity" is a quantity break.
 */
@Component({
  selector: 'erp-price-lists-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AutocompleteComponent, BadgeComponent, ButtonComponent, CardComponent, DecimalInputComponent, ErrorStateComponent, FormFieldComponent, InputComponent, PageHeaderComponent],
  template: `
    <erp-page-header title="Price Lists" subtitle="Different prices for different customers, and cheaper prices for bigger quantities" />
    @if (error(); as err) {
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else {
      <div class="cols">
        <div>
          @if (canEdit) {
            <erp-card title="New price list">
              <div class="row">
                <erp-form-field label="Code"><erp-input [(value)]="code" ariaLabel="Price list code" /></erp-form-field>
                <erp-form-field label="Name"><erp-input [(value)]="name" ariaLabel="Price list name" (enter)="saveList()" /></erp-form-field>
                <button erp-button variant="primary" type="button" data-save-list [loading]="busy()" (click)="saveList()">Save</button>
              </div>
              @if (listError()) {<p class="err" role="alert">{{ listError() }}</p>}
            </erp-card>
          }
          <erp-card [flush]="true">
            <table class="erp-table" aria-label="Price lists">
              <thead><tr><th>Code</th><th>Name</th><th></th><th></th></tr></thead>
              <tbody>
                @for (l of lists(); track l.id) {
                  <tr [class.sel]="l.id === selectedId()">
                    <td><button type="button" class="link" [attr.data-list]="l.code" (click)="select(l.id)">{{ l.code }}</button></td>
                    <td>{{ l.name }}</td>
                    <td>@if (l.is_default) {<erp-badge tone="success">For everyone</erp-badge>}</td>
                    <td class="acts">@if (canEdit && !l.is_default) {<button erp-button size="sm" type="button" (click)="makeDefault(l)">Use for everyone</button>}</td>
                  </tr>
                } @empty {
                  <tr><td colspan="4" class="muted">No price lists. Every item sells at its own sale price.</td></tr>
                }
              </tbody>
            </table>
          </erp-card>
        </div>

        @if (selected(); as l) {
          <erp-card [title]="'Prices on ' + l.name" [flush]="true">
            @if (canEdit) {
              <div class="row pad">
                <erp-form-field label="Item">
                  <erp-autocomplete [search]="lookups.searchItems" [display]="itemLabel" [detail]="itemDetail" [(selected)]="item" placeholder="Type name or code" ariaLabel="Item" />
                </erp-form-field>
                <erp-form-field label="From quantity" hint="Blank = any quantity."><erp-decimal-input [(value)]="minQty" [precision]="3" ariaLabel="From quantity" /></erp-form-field>
                <erp-form-field label="Price" [hint]="item() ? 'Normal price ' + money(item()!.sale_price) : ''"><erp-decimal-input [(value)]="price" [precision]="2" ariaLabel="Price" (enter)="savePrice()" /></erp-form-field>
                <button erp-button variant="primary" type="button" data-save-price [loading]="busy()" (click)="savePrice()">Set price</button>
              </div>
              @if (priceError()) {<p class="err pad" role="alert">{{ priceError() }}</p>}
            }
            <table class="erp-table" aria-label="Prices">
              <thead><tr><th>Item</th><th>Unit</th><th class="num">From quantity</th><th class="num">Price</th><th></th></tr></thead>
              <tbody>
                @for (p of prices(); track p.id) {
                  <tr>
                    <td>{{ p.item_code }} · {{ p.item_name }}</td>
                    <td>{{ p.uom }}</td>
                    <td class="num">{{ qty(p.min_qty) }}</td>
                    <td class="num">{{ money(p.price) }}</td>
                    <td class="acts">@if (canEdit) {<button erp-button size="sm" variant="danger" type="button" (click)="removePrice(p)">Remove</button>}</td>
                  </tr>
                } @empty {
                  <tr><td colspan="5" class="muted">No prices on this list yet.</td></tr>
                }
              </tbody>
            </table>
          </erp-card>
        }
      </div>
    }
  `,
  styles: `
    .cols { display: grid; grid-template-columns: minmax(320px, 2fr) 3fr; gap: var(--sp-3); align-items: start; }
    @media (max-width: 1000px) { .cols { grid-template-columns: 1fr; } }
    .row { display: flex; gap: var(--sp-3); align-items: flex-end; flex-wrap: wrap; }
    .pad { padding: var(--sp-3); margin: 0; }
    .acts { text-align: right; }
    .sel { background: var(--surface-2, rgba(0, 0, 0, 0.04)); }
    .link { background: none; border: 0; padding: 0; color: var(--primary); font-weight: 600; cursor: pointer; }
    .err { color: var(--danger); }
  `,
})
export class PriceListsPage {
  private readonly api = inject(ApiClient);
  private readonly toast = inject(ToastService);
  protected readonly lookups = inject(LookupApi);
  protected readonly canEdit = inject(AuthStore).can('inventory.price_list.edit');
  protected readonly itemLabel = itemLabel;
  protected readonly itemDetail = itemDetail;

  protected readonly lists = signal<PriceList[]>([]);
  protected readonly selectedId = signal<string | null>(null);
  protected readonly selected = computed(() => this.lists().find((l) => l.id === this.selectedId()) ?? null);
  protected readonly prices = signal<PriceRow[]>([]);
  protected readonly error = signal<ProblemDetails | null>(null);
  protected readonly busy = signal(false);
  protected readonly code = signal('');
  protected readonly name = signal('');
  protected readonly listError = signal('');
  protected readonly item = signal<ItemRef | null>(null);
  protected readonly minQty = signal('');
  protected readonly price = signal('');
  protected readonly priceError = signal('');

  constructor() {
    this.load();
  }

  protected load(): void {
    this.error.set(null);
    this.api
      .get<{ items: PriceList[] | null }>('/inventory/price-lists', undefined, { silent: true })
      .pipe(map((r) => (r.items ?? []).filter((l) => l.kind === 'sale')))
      .subscribe({
        next: (l) => {
          this.lists.set(l);
          if (!this.selected() && l.length) this.select(l[0].id);
        },
        error: (e: unknown) => this.error.set(toProblem(e)),
      });
  }

  protected select(id: string): void {
    this.selectedId.set(id);
    this.priceError.set('');
    this.loadPrices();
  }

  private loadPrices(): void {
    const id = this.selectedId();
    if (!id) return;
    this.api
      .get<{ items: PriceRow[] | null }>(`/inventory/price-lists/${id}/items`, undefined, { silent: true })
      .subscribe({ next: (r) => this.prices.set(r.items ?? []), error: () => this.prices.set([]) });
  }

  protected money(v: string): string {
    return formatMoney(v);
  }

  protected qty(v: string): string {
    return trimZeros(v) === '0' ? 'Any' : trimZeros(v);
  }

  private putList(body: Partial<PriceList>, done: (l: PriceList) => void): void {
    this.busy.set(true);
    this.api.put<PriceList>('/inventory/price-lists', clean({ kind: 'sale', ...body }), { silent: true }).subscribe({
      next: (l) => {
        this.busy.set(false);
        done(l);
        this.load();
      },
      error: (e: unknown) => {
        this.busy.set(false);
        const p = toProblem(e);
        this.listError.set(p.detail || p.title);
      },
    });
  }

  protected saveList(): void {
    if (!this.code().trim() || !this.name().trim()) return this.listError.set('Give the price list a code and a name.');
    this.listError.set('');
    // The first list is the one for everyone; later ones are given to customers or groups.
    this.putList({ code: this.code().trim(), name: this.name().trim(), is_default: this.lists().length === 0 }, (l) => {
      this.code.set('');
      this.name.set('');
      this.toast.success(`${l.name} saved`);
      this.select(l.id);
    });
  }

  protected makeDefault(l: PriceList): void {
    this.putList({ code: l.code, name: l.name, is_default: true }, () => this.toast.success(`${l.name} is now for everyone`));
  }

  protected savePrice(): void {
    const p = priceProblem(this.item()?.id, this.price(), this.minQty());
    if (p) return this.priceError.set(p);
    this.priceError.set('');
    this.busy.set(true);
    this.api
      .put<PriceRow>(`/inventory/price-lists/${this.selectedId()}/items`, { item_id: this.item()!.id, min_qty: this.minQty() || '0', price: this.price() }, { silent: true })
      .subscribe({
        next: () => {
          this.busy.set(false);
          this.item.set(null);
          this.minQty.set('');
          this.price.set('');
          this.loadPrices();
        },
        error: (e: unknown) => {
          this.busy.set(false);
          const pr = toProblem(e);
          this.priceError.set(pr.detail || pr.title);
        },
      });
  }

  protected removePrice(p: PriceRow): void {
    this.api.delete<void>(`/inventory/price-lists/${this.selectedId()}/items/${p.id}`, { silent: true }).subscribe({
      next: () => this.loadPrices(),
      error: (e: unknown) => this.toast.error('Not removed', toProblem(e).detail),
    });
  }
}
