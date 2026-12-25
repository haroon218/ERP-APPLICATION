import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { forkJoin } from 'rxjs';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { newIdempotencyKey } from '../../core/http/interceptors';
import { ToastService } from '../../core/notify/toast.service';
import { Category, LookupApi, Warehouse, warehouseOptionsFor } from '../../shared/data/lookup.api';
import { ButtonComponent, CardComponent, EmptyStateComponent, ErrorStateComponent, FormFieldComponent, InputComponent, PageHeaderComponent, SelectComponent } from '../../shared/ui';
import { formatMoney } from '../../shared/util/decimal';
import { today } from '../../shared/util/load';
import { CountLine, ShelfApi, countBody, countDiff, countProblem } from './shelf.api';

/**
 * Count by section (X1): choose a warehouse and a category (the shelf section), type what is on the shelf,
 * and post the differences as one adjustment: shortages as theft or missing, surpluses as found.
 */
@Component({
  selector: 'erp-stock-count-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonComponent, CardComponent, EmptyStateComponent, ErrorStateComponent, FormFieldComponent, InputComponent, PageHeaderComponent, SelectComponent],
  template: `
    <erp-page-header title="Stock Count" subtitle="Count one section at a time; the differences post as shrinkage or found stock.">
      <button erp-button variant="primary" type="button" [loading]="saving()" [disabled]="!changed().length || hasProblems()" (click)="post()">Post count</button>
    </erp-page-header>

    <div class="doc-stack">
      @if (mastersError(); as err) {
        <erp-error-state [problem]="err" (retry)="loadMasters()" />
      }
      <erp-card>
        <div class="doc-head">
          <erp-form-field label="Warehouse" [required]="true">
            <erp-select [options]="warehouseOptions()" [(value)]="warehouseId" ariaLabel="Warehouse" />
          </erp-form-field>
          <erp-form-field label="Section (category)">
            <erp-select [options]="categoryOptions()" [(value)]="categoryId" [clearable]="true" placeholder="All items" ariaLabel="Section" />
          </erp-form-field>
          <erp-form-field label="Date" [required]="true">
            <erp-input type="date" [(value)]="docDate" ariaLabel="Date" />
          </erp-form-field>
          <div class="actions"><button erp-button type="button" [loading]="loading()" [disabled]="!warehouseId()" (click)="load()">Start count</button></div>
        </div>
      </erp-card>

      @if (saveError(); as p) {
        <div class="note note-danger" role="alert">
          <strong>{{ p.title }}</strong>
          @if (p.detail) {
            <span>{{ p.detail }}</span>
          }
        </div>
      }

      @if (error(); as err) {
        <erp-error-state [problem]="err" (retry)="load()" />
      } @else if (!loaded()) {
        <erp-card><erp-empty-state title="Choose what to count" message="Pick the warehouse and a section, then start the count. You type what is on the shelf; the difference is posted." /></erp-card>
      } @else {
        <div class="kpis">
          <div><b>{{ counted() }}<small> / {{ lines().length }}</small></b><span>Counted</span></div>
          <div [class.warn]="changed().length > 0"><b>{{ changed().length }}</b><span>Differ from the books</span></div>
        </div>
        <erp-card title="Count sheet" subtitle="Leave a line empty when it was not counted" [flush]="true">
          @if (lines().length) {
            <div class="scroll"><table class="erp-table">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Name</th>
                  <th class="num">Book</th>
                  <th class="num">Counted</th>
                  <th class="num">Difference</th>
                </tr>
              </thead>
              <tbody>
                @for (l of lines(); track l.item_id; let i = $index) {
                  <tr>
                    <td>{{ l.code }}</td>
                    <td>{{ l.name }}</td>
                    <td class="num">{{ l.book }} {{ l.uom }}</td>
                    <td class="num count">
                      <input
                        class="erp-input"
                        inputmode="decimal"
                        [value]="l.counted"
                        (input)="setCount(i, $any($event.target).value)"
                        [attr.aria-label]="'Counted ' + l.name"
                        [attr.aria-invalid]="!!problem(l)"
                      />
                      @if (problem(l); as msg) {
                        <small class="bad">{{ msg }}</small>
                      }
                    </td>
                    <td class="num" [class.short]="isShort(l)" [class.over]="isOver(l)">{{ diff(l) }}</td>
                  </tr>
                }
              </tbody>
            </table></div>
          } @else {
            <erp-empty-state title="No items here" message="This section of the warehouse has no stock to count." />
          }
        </erp-card>
      }
    </div>
  `,
  styles: `
    .kpis {
      margin: 0;
    }
    .actions {
      display: flex;
      align-items: flex-end;
    }
    .count input {
      width: 110px;
      text-align: end;
      padding: 4px 8px;
      border: 1px solid var(--border);
      border-radius: 6px;
      background: var(--surface);
      color: inherit;
    }
    .scroll {
      overflow-x: auto;
    }
    .bad {
      display: block;
      color: var(--danger);
    }
    .short {
      color: var(--danger);
      font-weight: 600;
    }
    .over {
      color: var(--success);
      font-weight: 600;
    }
  `,
})
export class StockCountPage {
  private readonly api = inject(ShelfApi);
  private readonly lookups = inject(LookupApi);
  private readonly ctx = inject(ContextStore);
  private readonly toast = inject(ToastService);

  private readonly warehouses = signal<Warehouse[]>([]);
  private readonly categories = signal<Category[]>([]);
  protected readonly mastersError = signal<ProblemDetails | null>(null);
  protected readonly warehouseId = signal<string | null>(null);
  protected readonly categoryId = signal<string | null>(null);
  protected readonly docDate = signal(today());

  protected readonly lines = signal<CountLine[]>([]);
  protected readonly loading = signal(false);
  protected readonly loaded = signal(false);
  protected readonly error = signal<ProblemDetails | null>(null);
  protected readonly saving = signal(false);
  protected readonly saveError = signal<ProblemDetails | null>(null);
  private idempotencyKey = newIdempotencyKey();

  protected readonly warehouseOptions = computed(() => warehouseOptionsFor(this.warehouses(), this.ctx.branchId()));
  protected readonly categoryOptions = computed(() => this.categories().map((c) => ({ value: c.id, label: c.name })));
  protected readonly counted = computed(() => this.lines().filter((l) => l.counted.trim() !== '').length);
  protected readonly changed = computed(() => this.lines().filter((l) => countDiff(l) !== null));
  protected readonly hasProblems = computed(() => this.lines().some((l) => countProblem(l) !== null));

  constructor() {
    this.loadMasters();
  }

  protected loadMasters(): void {
    this.mastersError.set(null);
    forkJoin([this.lookups.warehouses(), this.lookups.categories()]).subscribe({
      next: ([w, c]) => {
        this.warehouses.set(w);
        this.categories.set(c);
        if (!this.warehouseId()) this.warehouseId.set(this.warehouseOptions()[0]?.value ?? null);
      },
      error: (e: unknown) => {
        this.lookups.reset();
        this.mastersError.set(toProblem(e));
      },
    });
  }

  protected load(): void {
    const wh = this.warehouseId();
    if (!wh) return;
    this.loading.set(true);
    this.error.set(null);
    this.saveError.set(null);
    this.api.stock(wh, this.categoryId()).subscribe({
      next: (rows) => {
        this.lines.set(rows.map((r) => ({ item_id: r.item_id, code: r.code, name: r.name, uom: r.uom, book: r.qty, counted: '' })));
        this.idempotencyKey = newIdempotencyKey();
        this.loading.set(false);
        this.loaded.set(true);
      },
      error: (e: unknown) => {
        this.error.set(toProblem(e));
        this.loading.set(false);
      },
    });
  }

  protected setCount(i: number, v: string): void {
    this.lines.update((list) => list.map((l, j) => (j === i ? { ...l, counted: v } : l)));
  }

  protected problem(l: CountLine): string | null {
    return countProblem(l);
  }

  protected diff(l: CountLine): string {
    const d = countDiff(l);
    if (d === null) return l.counted.trim() === '' ? '' : '0';
    return d.startsWith('-') ? d : `+${d}`;
  }

  protected isShort(l: CountLine): boolean {
    return countDiff(l)?.startsWith('-') ?? false;
  }

  protected isOver(l: CountLine): boolean {
    const d = countDiff(l);
    return d !== null && !d.startsWith('-');
  }

  protected post(): void {
    if (this.saving() || this.hasProblems()) return;
    const section = this.categories().find((c) => c.id === this.categoryId())?.name ?? 'all items';
    const body = countBody(this.warehouseId()!, this.docDate(), section, this.lines());
    if (!body) return;
    this.saving.set(true);
    this.saveError.set(null);
    this.api.postCount(body, this.idempotencyKey).subscribe({
      next: (doc) => {
        this.saving.set(false);
        if (doc.status === 'submitted') {
          this.toast.warning(`Count ${doc.doc_no} is waiting for approval`, `Value ${formatMoney(doc.total_value)}.`);
        } else {
          const short = this.changed().filter((l) => this.isShort(l)).length;
          this.toast.success(`Count ${doc.doc_no} posted`, `${short} items short, ${this.changed().length - short} over. See Reports → Shrinkage for the value.`);
        }
        this.load();
      },
      error: (e: unknown) => {
        const p = toProblem(e);
        if (p.status >= 400 && p.status < 500) this.idempotencyKey = newIdempotencyKey();
        this.saveError.set(p);
        this.saving.set(false);
      },
    });
  }
}
