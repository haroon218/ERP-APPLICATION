import { ChangeDetectionStrategy, Component, effect, inject, input, signal, untracked } from '@angular/core';
import { AuthStore } from '../../core/auth/auth.store';
import { toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { ItemRef, LookupApi, itemDetail, itemLabel } from '../../shared/data/lookup.api';
import { AutocompleteComponent, ButtonComponent, CardComponent } from '../../shared/ui';
import { formatMoney } from '../../shared/util/decimal';
import { Accessory, ItemsApi } from './items.api';

/** The accessories list with one more item added at the end (nothing when it is the item itself or already listed). */
export function addAccessory(list: Accessory[], itemId: string, add: Accessory): Accessory[] {
  if (add.id === itemId || list.some((a) => a.id === add.id)) return list;
  return [...list, add];
}

/**
 * Item → Accessories (X7): items the till suggests when this one is sold (a phone suggests its case and charger).
 */
@Component({
  selector: 'erp-item-accessories',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AutocompleteComponent, ButtonComponent, CardComponent],
  template: `
    <erp-card title="Accessories" subtitle="Suggested at the till when this item is sold">
      <ul class="list" data-accessories>
        @for (a of list(); track a.id; let i = $index) {
          <li>
            <span>{{ a.name }} <span class="muted">{{ a.code }} · {{ money(a.sale_price) }}</span></span>
            @if (canEdit) {<button erp-button size="sm" type="button" [attr.aria-label]="'Remove ' + a.name" (click)="remove(i)">Remove</button>}
          </li>
        } @empty {
          <li class="muted">No accessories. Add the items a customer usually buys with this one.</li>
        }
      </ul>
      @if (canEdit) {
        <div class="add">
          <erp-autocomplete [search]="lookups.searchItems" [display]="itemLabel" [detail]="itemDetail" [selected]="picked()" (selectedChange)="pick($event)" placeholder="Add an accessory" ariaLabel="Add accessory" />
          <button erp-button variant="primary" type="button" data-save-accessories [disabled]="!dirty()" [loading]="busy()" (click)="save()">Save accessories</button>
        </div>
      }
    </erp-card>
  `,
  styles: `
    .list {
      list-style: none;
      margin: 0 0 var(--sp-3);
      padding: 0;
      display: grid;
      gap: var(--sp-2);
    }
    .list li {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: var(--sp-3);
    }
    .add {
      display: flex;
      gap: var(--sp-3);
      align-items: center;
      max-width: 560px;
    }
    .muted {
      font-size: 13px;
    }
  `,
})
export class AccessoriesCardComponent {
  readonly itemId = input.required<string>();
  private readonly api = inject(ItemsApi);
  private readonly toast = inject(ToastService);
  protected readonly lookups = inject(LookupApi);
  protected readonly canEdit = inject(AuthStore).can('inventory.item.edit');
  protected readonly itemLabel = itemLabel;
  protected readonly itemDetail = itemDetail;

  protected readonly list = signal<Accessory[]>([]);
  protected readonly dirty = signal(false);
  protected readonly busy = signal(false);
  protected readonly picked = signal<ItemRef | null>(null);

  constructor() {
    effect(() => {
      const id = this.itemId();
      untracked(() =>
        this.api.accessories(id).subscribe({
          next: (rows) => {
            this.list.set(rows);
            this.dirty.set(false);
          },
          error: () => this.list.set([]),
        }),
      );
    });
  }

  protected money(v: string): string {
    return formatMoney(v);
  }

  protected pick(v: unknown): void {
    const it = v as ItemRef | null;
    this.picked.set(it);
    if (!it) return;
    setTimeout(() => this.picked.set(null));
    const next = addAccessory(this.list(), this.itemId(), { id: it.id, code: it.code, name: it.name, sale_price: it.sale_price });
    if (next !== this.list()) {
      this.list.set(next);
      this.dirty.set(true);
    }
  }

  protected remove(i: number): void {
    this.list.set(this.list().filter((_, j) => j !== i));
    this.dirty.set(true);
  }

  protected save(): void {
    this.busy.set(true);
    this.api.setAccessories(
      this.itemId(),
      this.list().map((a) => a.id),
    ).subscribe({
      next: (rows) => {
        this.busy.set(false);
        this.list.set(rows);
        this.dirty.set(false);
        this.toast.success('Accessories saved', 'The till suggests them when this item is sold.');
      },
      error: (e: unknown) => {
        this.busy.set(false);
        this.toast.problem(toProblem(e));
      },
    });
  }
}
