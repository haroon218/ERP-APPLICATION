import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { PosPrinter } from '../../pos/pos-printer';
import { Category, LookupApi } from '../../shared/data/lookup.api';
import { ButtonComponent, CardComponent, ErrorStateComponent, FormFieldComponent, InputComponent, PageHeaderComponent, SelectComponent } from '../../shared/ui';
import { code128Svg } from '../../shared/util/code128';
import { formatMoney } from '../../shared/util/decimal';
import { LabelItem, ShelfApi, labelsHtml } from './shelf.api';

/**
 * Shelf labels (X1): pick a category or search, tick the items, choose copies and print name, price and a
 * Code 128 barcode of the item code. Printing goes through a hidden frame, so this page stays as it is.
 */
@Component({
  selector: 'erp-shelf-labels-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonComponent, CardComponent, ErrorStateComponent, FormFieldComponent, InputComponent, PageHeaderComponent, SelectComponent],
  template: `
    <erp-page-header title="Shelf Labels" subtitle="Print the name, price and barcode of items for the shelf.">
      <button erp-button variant="primary" type="button" [disabled]="!chosen().length" (click)="print()">Print {{ labelCount() }} labels</button>
    </erp-page-header>

    <div class="doc-stack">
      <erp-card>
        <div class="doc-head">
          <erp-form-field label="Category">
            <erp-select [options]="categoryOptions()" [(value)]="categoryId" [clearable]="true" placeholder="All categories" ariaLabel="Category" />
          </erp-form-field>
          <erp-form-field label="Search" hint="Name, code or barcode.">
            <erp-input type="search" [(value)]="q" ariaLabel="Search items" (keydown.enter)="load()" />
          </erp-form-field>
          <erp-form-field label="Copies of each">
            <erp-input [(value)]="copies" ariaLabel="Copies of each" />
          </erp-form-field>
          <div class="actions"><button erp-button type="button" [loading]="loading()" (click)="load()">Show items</button></div>
        </div>
      </erp-card>

      @if (error(); as err) {
        <erp-error-state [problem]="err" (retry)="load()" />
      } @else if (loaded()) {
        <erp-card [title]="items().length + ' items'" [flush]="true">
          @if (items().length) {
            <table class="erp-table">
              <thead>
                <tr>
                  <th class="tick"><input type="checkbox" [checked]="allPicked()" (change)="pickAll($any($event.target).checked)" aria-label="Pick all" /></th>
                  <th>Code</th>
                  <th>Name</th>
                  <th class="num">Price</th>
                  <th>Label</th>
                </tr>
              </thead>
              <tbody>
                @for (it of items(); track it.id) {
                  <tr>
                    <td class="tick"><input type="checkbox" [checked]="picked().has(it.id)" (change)="toggle(it.id)" [attr.aria-label]="'Pick ' + it.name" /></td>
                    <td>{{ it.code }}</td>
                    <td>{{ it.name }}</td>
                    <td class="num">{{ money(it.sale_price) }}</td>
                    <td class="bc" [innerHTML]="barcode(it.code)"></td>
                  </tr>
                }
              </tbody>
            </table>
          } @else {
            <p class="muted empty">No items match. Choose another category or search.</p>
          }
        </erp-card>
      }
    </div>
  `,
  styles: `
    .actions {
      display: flex;
      align-items: flex-end;
    }
    .tick {
      width: 40px;
    }
    .bc {
      line-height: 0;
    }
    .empty {
      padding: var(--sp-3);
      margin: 0;
    }
  `,
})
export class ShelfLabelsPage {
  private readonly api = inject(ShelfApi);
  private readonly lookups = inject(LookupApi);
  private readonly ctx = inject(ContextStore);
  private readonly printer = inject(PosPrinter);
  private readonly sanitizer = inject(DomSanitizer);

  private readonly categories = signal<Category[]>([]);
  protected readonly categoryId = signal<string | null>(null);
  protected readonly q = signal('');
  protected readonly copies = signal('1');
  protected readonly items = signal<LabelItem[]>([]);
  protected readonly picked = signal<Set<string>>(new Set());
  protected readonly loading = signal(false);
  protected readonly loaded = signal(false);
  protected readonly error = signal<ProblemDetails | null>(null);

  protected readonly categoryOptions = computed(() => this.categories().map((c) => ({ value: c.id, label: c.name })));
  protected readonly chosen = computed(() => this.items().filter((i) => this.picked().has(i.id)));
  protected readonly allPicked = computed(() => this.items().length > 0 && this.chosen().length === this.items().length);
  private readonly copyCount = computed(() => Math.max(1, Math.min(100, parseInt(this.copies(), 10) || 1)));
  protected readonly labelCount = computed(() => this.chosen().length * this.copyCount());

  private readonly svgs = new Map<string, SafeHtml>();

  constructor() {
    this.lookups.categories().subscribe({ next: (c) => this.categories.set(c), error: () => this.categories.set([]) });
  }

  protected load(): void {
    this.loading.set(true);
    this.error.set(null);
    this.api.items(this.q().trim(), this.categoryId()).subscribe({
      next: (list) => {
        this.items.set(list);
        this.picked.set(new Set(list.map((i) => i.id)));
        this.loading.set(false);
        this.loaded.set(true);
      },
      error: (e: unknown) => {
        this.error.set(toProblem(e));
        this.loading.set(false);
      },
    });
  }

  protected toggle(id: string): void {
    this.picked.update((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }

  protected pickAll(on: boolean): void {
    this.picked.set(on ? new Set(this.items().map((i) => i.id)) : new Set());
  }

  protected money(v: string): string {
    return formatMoney(v);
  }

  /** The barcode is our own SVG of the item code (no user HTML), so it is trusted. */
  protected barcode(code: string): SafeHtml {
    let s = this.svgs.get(code);
    if (!s) {
      s = this.sanitizer.bypassSecurityTrustHtml(code128Svg(code, 28, 1));
      this.svgs.set(code, s);
    }
    return s;
  }

  protected print(): void {
    if (!this.chosen().length) return;
    this.printer.print(labelsHtml(this.chosen(), this.copyCount(), this.ctx.currency()));
  }
}
