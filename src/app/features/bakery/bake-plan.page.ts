import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { newIdempotencyKey } from '../../core/http/interceptors';
import { ToastService } from '../../core/notify/toast.service';
import { LookupApi, Warehouse, warehouseOptionsFor } from '../../shared/data/lookup.api';
import { BadgeComponent, ButtonComponent, CardComponent, DecimalInputComponent, EmptyStateComponent, FormFieldComponent, InputComponent, PageHeaderComponent, SelectComponent } from '../../shared/ui';
import { dec, formatMoney } from '../../shared/util/decimal';
import { trimZeros } from '../../shared/util/doc-lines';
import { today } from '../../shared/util/load';
import { BakePlan, BakeResult, BakeryApi, bakeLines } from './bakery.api';

/**
 * Make → Bake Plan (bakery, X4, ADR-0053): what to bake for a day. Each product with a recipe is suggested up to
 * its par (reorder level), less what is still fresh, plus the day's pre-orders. The baker changes the quantities,
 * checks the flour and butter it takes, and bakes: one assembly per product, each batch dated by its shelf life.
 */
@Component({
  selector: 'erp-bake-plan-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, BadgeComponent, ButtonComponent, CardComponent, DecimalInputComponent, EmptyStateComponent, FormFieldComponent, InputComponent, PageHeaderComponent, SelectComponent],
  template: `
    <erp-page-header title="Bake plan" subtitle="Up to each item's shelf target, less what is still fresh, plus the day's pre-orders">
      @if (canPreorders) {<a erp-button routerLink="/sales/preorders">Pre-orders</a>}
      @if (canBake) {<button erp-button variant="primary" type="button" data-bake [loading]="baking()" [disabled]="!toBake()" (click)="bake()">{{ toBake() ? 'Bake ' + toBake() + (toBake() === 1 ? ' item' : ' items') : 'Bake' }}</button>}
    </erp-page-header>
    <div class="doc-stack">
      <erp-card>
        <div class="doc-head">
          <erp-form-field label="Warehouse" [required]="true">
            <erp-select [options]="warehouseOptions()" [value]="warehouseId()" (valueChange)="warehouseId.set($event); load()" ariaLabel="Warehouse" />
          </erp-form-field>
          <erp-form-field label="Bake for">
            <erp-input type="date" [value]="date()" (valueChange)="date.set($event); load()" ariaLabel="Bake for" />
          </erp-form-field>
        </div>
      </erp-card>
      @if (error(); as p) {
        <div class="note note-danger" role="alert"><strong>{{ p.title }}</strong> @if (p.detail) {<span>{{ p.detail }}</span>}</div>
      }
      @if (done(); as d) {
        <div class="note note-info" role="status" data-baked>
          <strong>Baked, cost {{ money(d.cost) }}</strong>
          @for (b of d.batches; track b.item_id) {
            <span>{{ qty(b.qty) }} {{ b.name }} ({{ b.doc_no }}) · cost {{ money(b.cost) }}{{ b.expiry_date ? ' · sell by ' + b.expiry_date : '' }}</span>
          }
        </div>
      }
      @if (shorts()) {
        <div class="note note-warning" role="status">{{ shorts() }} {{ shorts() === 1 ? 'ingredient is' : 'ingredients are' }} short for this plan. Buy more, or bake less.</div>
      }
      <div class="split">
      <erp-card title="Products" [flush]="true">
        <div class="scroll"><table class="erp-table" aria-label="Bake plan">
          <thead><tr><th>Item</th><th class="num">Shelf target</th><th class="num">Still fresh</th><th class="num">Pre-orders</th><th class="num">Suggested</th><th class="num">Bake</th></tr></thead>
          <tbody>
            @for (l of plan()?.lines ?? []; track l.item_id; let i = $index) {
              <tr>
                <td><strong>{{ l.name }}</strong>&ngsp;<span class="muted">{{ l.code }}</span></td>
                <td class="num">{{ qty(l.par) }}</td>
                <td class="num">{{ qty(l.fresh) }}</td>
                <td class="num">{{ qty(l.preorders) }}</td>
                <td class="num">{{ qty(l.suggested) }}</td>
                <td class="num qty"><erp-decimal-input [value]="qtys()[i]" (valueChange)="setQty(i, $event)" [precision]="3" [ariaLabel]="'Bake ' + l.code" /></td>
              </tr>
            } @empty {
              <tr><td colspan="6">
                @if (loading()) {<p class="muted">Working out the plan…</p>} @else {
                  <erp-empty-state title="No item has a recipe yet" message="Give the items you bake a recipe, and a reorder level as the amount the shelf should hold." />
                }
              </td></tr>
            }
          </tbody>
        </table></div>
        @if (changed()) {
          <div class="foot"><span class="muted">The ingredients are for the old quantities.</span><button erp-button type="button" data-recalc (click)="recalc()">Work out the ingredients again</button></div>
        }
      </erp-card>
      <erp-card title="Ingredients" [flush]="true">
        <div class="scroll"><table class="erp-table" aria-label="Ingredients">
          <thead><tr><th>Ingredient</th><th class="num">Needed</th><th class="num">In stock</th><th>Short</th></tr></thead>
          <tbody>
            @for (n of plan()?.needs ?? []; track n.item_id) {
              <tr>
                <td><strong>{{ n.name }}</strong></td>
                <td class="num">{{ qty(n.need) }} {{ n.uom }}</td>
                <td class="num">{{ qty(n.on_hand) }} {{ n.uom }}</td>
                <td>@if (isShort(n.short)) {<erp-badge tone="danger">{{ qty(n.short) }} {{ n.uom }} short</erp-badge>} @else {<erp-badge tone="success">Enough</erp-badge>}</td>
              </tr>
            } @empty {
              <tr><td colspan="4" class="muted">Nothing to bake, so nothing is needed.</td></tr>
            }
          </tbody>
        </table></div>
      </erp-card>
      </div>
    </div>
  `,
  styles: `
    .qty { width: 150px; }
    .split { display: grid; grid-template-columns: minmax(0, 3fr) minmax(0, 2fr); gap: var(--sp-4); align-items: start; }
    @media (max-width: 1100px) { .split { grid-template-columns: minmax(0, 1fr); } }
    .scroll { overflow-x: auto; }
    @media (max-width: 720px) { .scroll > table { min-width: 620px; } }
    .foot { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--sp-3); padding: var(--sp-3); }
    .note span { display: block; }
  `,
})
export class BakePlanPage {
  private readonly api = inject(BakeryApi);
  private readonly lookups = inject(LookupApi);
  private readonly ctx = inject(ContextStore);
  private readonly toast = inject(ToastService);

  private readonly auth = inject(AuthStore);
  protected readonly canBake = this.auth.can('mfg.assembly.create');
  protected readonly canPreorders = this.auth.can('sales.preorder.view');
  protected readonly toBake = computed(() => bakeLines((this.plan()?.lines ?? []).map((l, i) => ({ item_id: l.item_id, qty: this.qtys()[i] || '0' }))).length);
  protected readonly shorts = computed(() => (this.plan()?.needs ?? []).filter((n) => this.isShort(n.short)).length);

  private readonly warehouses = signal<Warehouse[]>([]);
  protected readonly warehouseOptions = computed(() => warehouseOptionsFor(this.warehouses(), this.ctx.branchId()));
  protected readonly warehouseId = signal<string | null>(null);
  protected readonly date = signal(today());
  protected readonly plan = signal<BakePlan | null>(null);
  protected readonly qtys = signal<string[]>([]);
  protected readonly changed = signal(false);
  protected readonly loading = signal(false);
  protected readonly baking = signal(false);
  protected readonly error = signal<ProblemDetails | null>(null);
  protected readonly done = signal<BakeResult | null>(null);
  private key = newIdempotencyKey();

  constructor() {
    this.lookups.warehouses().subscribe({
      next: (w) => {
        this.warehouses.set(w);
        this.warehouseId.set(this.warehouseOptions()[0]?.value ?? null);
        this.load();
      },
      error: (e: unknown) => this.error.set(toProblem(e)),
    });
  }

  protected money(v: string): string {
    return formatMoney(v);
  }

  protected qty(v: string): string {
    return trimZeros(v);
  }

  protected isShort(v: string): boolean {
    return dec(v || '0').gt(0);
  }

  protected setQty(i: number, v: string | null): void {
    this.qtys.update((q) => q.map((x, j) => (j === i ? (v ?? '') : x)));
    this.changed.set(true);
  }

  /** The plan with its suggestions. */
  protected load(): void {
    this.fetch(undefined);
  }

  /** The ingredients for the quantities typed in. */
  protected recalc(): void {
    this.fetch(this.current());
  }

  private current(): { item_id: string; qty: string }[] {
    const lines = this.plan()?.lines ?? [];
    return lines.map((l, i) => ({ item_id: l.item_id, qty: this.qtys()[i] || '0' }));
  }

  private fetch(lines: { item_id: string; qty: string }[] | undefined): void {
    const wh = this.warehouseId();
    if (!wh) return;
    this.loading.set(true);
    this.error.set(null);
    this.api.plan(this.date(), wh, lines).subscribe({
      next: (p) => {
        this.plan.set(p);
        this.qtys.set(p.lines.map((l) => trimZeros(l.qty)));
        this.changed.set(false);
        this.loading.set(false);
      },
      error: (e: unknown) => {
        this.loading.set(false);
        this.error.set(toProblem(e));
      },
    });
  }

  protected bake(): void {
    const wh = this.warehouseId();
    const lines = bakeLines(this.current());
    if (!wh || this.baking()) return;
    if (!lines.length) {
      this.toast.warning('Nothing to bake', 'Give at least one item a quantity.');
      return;
    }
    this.baking.set(true);
    this.error.set(null);
    this.api.bake(this.date(), wh, lines, this.key).subscribe({
      next: (r) => {
        this.baking.set(false);
        this.key = newIdempotencyKey();
        this.done.set(r);
        this.toast.success(`Baked ${r.batches.length} ${r.batches.length === 1 ? 'item' : 'items'}`, `Cost ${formatMoney(r.cost)}.`);
        this.load();
      },
      error: (e: unknown) => {
        this.baking.set(false);
        const p = toProblem(e);
        if (p.status >= 400 && p.status < 500) this.key = newIdempotencyKey();
        this.error.set(p);
      },
    });
  }
}
