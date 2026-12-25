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
  DialogComponent,
  EmptyStateComponent,
  ErrorStateComponent,
  FormFieldComponent,
  IconComponent,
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
  imports: [AutocompleteComponent, BadgeComponent, ButtonComponent, CardComponent, DecimalInputComponent, DialogComponent, EmptyStateComponent, ErrorStateComponent, FormFieldComponent, IconComponent, InputComponent, PageHeaderComponent],
  template: `
    <erp-page-header title="Price lists" subtitle="Different prices for different customers, and cheaper prices for bigger quantities">
      @if (canEdit) {<button erp-button variant="primary" type="button" data-new-list (click)="startList(null)"><erp-icon name="plus" [size]="16" />New price list</button>}
    </erp-page-header>
    @if (error(); as err) {
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else {
      @if (!lists().length) {
        <erp-card>
          <erp-empty-state title="No price lists" message="Every item sells at its own sale price. Make a list for wholesale customers, or for cheaper prices on bigger quantities.">
            @if (canEdit) {<button erp-button variant="primary" type="button" (click)="startList(null)">New price list</button>}
          </erp-empty-state>
        </erp-card>
      } @else {
      <div class="cols">
        <erp-card title="Lists" [flush]="true">
          <ul class="rows" aria-label="Price lists">
            @for (l of lists(); track l.id) {
              <li [class.sel]="l.id === selectedId()">
                <button type="button" class="pick" [attr.data-list]="l.code" [attr.aria-current]="l.id === selectedId()" (click)="select(l.id)">
                  <strong>{{ l.name }}</strong><span class="muted">{{ l.code }}</span>
                </button>
                @if (l.is_default) {<erp-badge tone="success">For everyone</erp-badge>}
              </li>
            }
          </ul>
        </erp-card>

        @if (selected(); as l) {
          <erp-card [title]="l.name" [flush]="true">
            @if (canEdit) {
              <div card-actions class="acts">
                @if (!l.is_default) {<button erp-button size="sm" variant="ghost" type="button" (click)="making.set(l)">Use for everyone</button>}
                <button erp-button size="sm" type="button" (click)="startList(l)">Rename</button>
                <button erp-button size="sm" variant="primary" type="button" data-new-price (click)="startPrice(null)">Add price</button>
              </div>
            }
            <p class="who muted">{{ l.is_default ? 'Every customer pays these prices, unless they or their group have another list.' : 'Given on the customer screen or to a customer group. Items not on the list sell at their own sale price.' }}</p>
            @if (prices().length > 8 || find()) {
              <div class="toolbar"><erp-input class="search" type="search" [(value)]="find" placeholder="Search an item" ariaLabel="Search an item" /></div>
            }
            <div class="scroll"><table class="erp-table" aria-label="Prices">
              <thead><tr><th>Item</th><th>Unit</th><th class="num">From quantity</th><th class="num">Price</th><th></th></tr></thead>
              <tbody>
                @for (p of shown(); track p.id) {
                  <tr>
                    <td><strong>{{ p.item_name }}</strong>&ngsp;<span class="muted">{{ p.item_code }}</span></td>
                    <td>{{ p.uom }}</td>
                    <td class="num">{{ qty(p.min_qty) }}</td>
                    <td class="num">{{ money(p.price) }}</td>
                    <td>@if (canEdit) {<div class="acts">
                      <button erp-button size="sm" type="button" (click)="startPrice(p)">Change</button>
                      <button erp-button size="sm" variant="ghost" type="button" (click)="removePrice(p)">Remove</button>
                    </div>}</td>
                  </tr>
                } @empty {
                  <tr><td colspan="5"><erp-empty-state [title]="find() ? 'No such item on this list' : 'No prices on this list yet'" message="Add the items that sell at a different price here." /></td></tr>
                }
              </tbody>
            </table></div>
          </erp-card>
        }
      </div>
      }
    }

    <erp-dialog [title]="renaming() ? 'Rename ' + renaming()!.name : 'New price list'" [side]="true" width="420px" [(visible)]="listOpen">
      <div class="fields">
        @if (!renaming()) {<erp-form-field label="Code" [required]="true" hint="Short, for example WHOLESALE. It cannot be changed later."><erp-input [(value)]="code" ariaLabel="Price list code" /></erp-form-field>}
        <erp-form-field label="Name" [required]="true"><erp-input [(value)]="name" ariaLabel="Price list name" (enter)="saveList()" /></erp-form-field>
      </div>
      @if (!renaming() && !lists().length) {<p class="muted">The first list applies to everyone. Later ones are given to customers or groups.</p>}
      @if (listError()) {<div class="note note-danger" role="alert">{{ listError() }}</div>}
      <div dialog-footer class="acts">
        <button erp-button type="button" (click)="listOpen.set(false)">Go back</button>
        <button erp-button variant="primary" type="button" data-save-list [loading]="busy()" (click)="saveList()">Save</button>
      </div>
    </erp-dialog>

    <erp-dialog [title]="changing() ? 'Change the price' : 'Add a price'" [side]="true" width="420px" [(visible)]="priceOpen">
      <div class="fields">
        @if (changing(); as c) {
          <p class="what"><strong>{{ c.item_name }}</strong><br /><span class="muted">{{ c.item_code }}, {{ qty(c.min_qty) === 'Any' ? 'any quantity' : 'from ' + qty(c.min_qty) + ' ' + c.uom }}</span></p>
        } @else {
          <erp-form-field label="Item" [required]="true">
            <erp-autocomplete [search]="lookups.searchItems" [display]="itemLabel" [detail]="itemDetail" [(selected)]="item" placeholder="Type name or code" ariaLabel="Item" />
          </erp-form-field>
          <erp-form-field label="From quantity" hint="Leave empty for any quantity."><erp-decimal-input [(value)]="minQty" [precision]="3" ariaLabel="From quantity" /></erp-form-field>
        }
        <erp-form-field label="Price" [required]="true" [hint]="item() ? 'Normal price ' + money(item()!.sale_price) : ''"><erp-decimal-input [(value)]="price" [precision]="2" ariaLabel="Price" (enter)="savePrice()" /></erp-form-field>
      </div>
      @if (priceError()) {<div class="note note-danger" role="alert">{{ priceError() }}</div>}
      <div dialog-footer class="acts">
        <button erp-button type="button" (click)="priceOpen.set(false)">Close</button>
        <button erp-button variant="primary" type="button" data-save-price [loading]="busy()" (click)="savePrice()">{{ changing() ? 'Save price' : 'Save and add next' }}</button>
      </div>
    </erp-dialog>

    <erp-dialog [title]="'Use ' + (making()?.name ?? '') + ' for everyone?'" [visible]="!!making()" (visibleChange)="$event || making.set(null)">
      <p>From now on every customer without a list of their own pays these prices.</p>
      <div dialog-footer class="acts">
        <button erp-button type="button" (click)="making.set(null)">Go back</button>
        <button erp-button variant="primary" type="button" (click)="makeDefault(making()!)">Use for everyone</button>
      </div>
    </erp-dialog>
  `,
  styles: `
    .cols { display: grid; grid-template-columns: 280px minmax(0, 1fr); gap: var(--sp-4); align-items: start; }
    @media (max-width: 1000px) { .cols { grid-template-columns: minmax(0, 1fr); } }
    .acts { display: flex; flex-wrap: wrap; gap: var(--sp-2); justify-content: flex-end; }
    .rows { margin: 0; padding: 0; list-style: none; }
    .rows > li { padding: 0; padding-inline-end: var(--sp-3); }
    .rows > .sel { background: var(--brand-50); }
    .pick { flex: 1; display: grid; gap: 2px; padding: 10px 16px; border: 0; background: none; color: inherit; font: inherit; text-align: start; cursor: pointer; }
    .pick .muted { font-size: 12px; }
    .who { margin: 0; padding: var(--sp-3) var(--sp-4); font-size: 13px; }
    .fields { display: grid; gap: var(--sp-4); }
    .what { margin: 0; }
    .note { margin-top: var(--sp-4); }
    .scroll { overflow-x: auto; }
    @media (max-width: 720px) { .scroll > table { min-width: 620px; } }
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

  protected readonly find = signal('');
  protected readonly shown = computed(() => {
    const q = this.find().trim().toLowerCase();
    return this.prices().filter((p) => !q || `${p.item_code} ${p.item_name}`.toLowerCase().includes(q));
  });
  protected readonly listOpen = signal(false);
  protected readonly renaming = signal<PriceList | null>(null);
  protected readonly making = signal<PriceList | null>(null);
  protected readonly priceOpen = signal(false);
  protected readonly changing = signal<PriceRow | null>(null);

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
    this.find.set('');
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

  protected startList(l: PriceList | null): void {
    this.renaming.set(l);
    this.code.set(l?.code ?? '');
    this.name.set(l?.name ?? '');
    this.listError.set('');
    this.listOpen.set(true);
  }

  protected saveList(): void {
    const old = this.renaming();
    const used = this.lists().find((l) => l.code === this.code().trim().toUpperCase());
    // The server saves by code: a new list with a used code would rename the old one.
    if (!old && used) return this.listError.set(`${used.code} is already the code of ${used.name}.`);
    if (!this.code().trim() || !this.name().trim()) return this.listError.set('Give the price list a code and a name.');
    this.listError.set('');
    // The first list is the one for everyone; later ones are given to customers or groups.
    this.putList({ code: this.code().trim(), name: this.name().trim(), is_default: old ? old.is_default : this.lists().length === 0 }, (l) => {
      this.listOpen.set(false);
      this.toast.success(`${l.name} saved`);
      this.select(l.id);
    });
  }

  protected makeDefault(l: PriceList): void {
    this.making.set(null);
    this.putList({ code: l.code, name: l.name, is_default: true }, () => this.toast.success(`${l.name} is now for everyone`));
  }

  protected startPrice(p: PriceRow | null): void {
    this.changing.set(p);
    this.item.set(null);
    this.minQty.set(p ? trimZeros(p.min_qty) : '');
    this.price.set(p ? trimZeros(p.price) : '');
    this.priceError.set('');
    this.priceOpen.set(true);
  }

  protected savePrice(): void {
    const itemId = this.changing()?.item_id ?? this.item()?.id;
    const p = priceProblem(itemId, this.price(), this.minQty());
    if (p) return this.priceError.set(p);
    this.priceError.set('');
    this.busy.set(true);
    this.api
      .put<PriceRow>(`/inventory/price-lists/${this.selectedId()}/items`, { item_id: itemId!, min_qty: this.minQty() || '0', price: this.price() }, { silent: true })
      .subscribe({
        next: () => {
          this.busy.set(false);
          if (this.changing()) this.priceOpen.set(false);
          this.toast.success('Price saved');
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
