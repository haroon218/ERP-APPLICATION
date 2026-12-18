import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { newIdempotencyKey } from '../../core/http/interceptors';
import { ToastService } from '../../core/notify/toast.service';
import { ItemRef, LookupApi, Warehouse, itemDetail, itemLabel, warehouseOptionsFor } from '../../shared/data/lookup.api';
import { AutocompleteComponent, BadgeComponent, ButtonComponent, CardComponent, DecimalInputComponent, FormFieldComponent, InputComponent, PageHeaderComponent, SelectComponent } from '../../shared/ui';
import { dec, formatMoney } from '../../shared/util/decimal';
import { trimZeros } from '../../shared/util/doc-lines';
import { today } from '../../shared/util/load';
import { AssemblyApi, TransformResult } from './assembly.api';
import { BatchPlan, ProcessApi, batchBody, batchProblem, yieldPct } from './process.api';

/**
 * Make → Batches (process manufacturing, X9, ADR-0055): make a batch from a product's formula. The ingredients are
 * worked out for the batch size; one quoted at a strength is taken by the strength of the lot used (more of a weak
 * lot). The operator records what was really made (the yield) and what else came out (by-products).
 */
@Component({
  selector: 'erp-batch-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, AutocompleteComponent, BadgeComponent, ButtonComponent, CardComponent, DecimalInputComponent, FormFieldComponent, InputComponent, PageHeaderComponent, SelectComponent],
  template: `
    <erp-page-header title="Batches" subtitle="Make a batch from a formula: ingredients by the strength of their lot, what was really made, and what else came out.">
      <a erp-button [routerLink]="['/reports']" [queryParams]="{ report: 'mfg.batch_yield' }">Batch yield</a>
      <a erp-button routerLink="/make/trace">Lot trace</a>
      <button erp-button variant="primary" type="button" data-make-batch [loading]="making()" [disabled]="!plan()" (click)="make()">Make batch</button>
    </erp-page-header>
    <div class="doc-stack">
      <erp-card>
        <div class="doc-head">
          <erp-form-field label="Product" [required]="true" hint="An item with a formula (item screen → Recipe).">
            <erp-autocomplete [search]="lookups.searchItems" [display]="itemLabel" [detail]="itemDetail" [selected]="item()" (selectedChange)="item.set($event); refresh()" ariaLabel="Product" />
          </erp-form-field>
          <erp-form-field label="Batch size" [required]="true" hint="What the formula should give.">
            <erp-decimal-input [value]="size()" (valueChange)="size.set($event); refresh()" [precision]="3" ariaLabel="Batch size" />
          </erp-form-field>
          <erp-form-field label="Warehouse" [required]="true">
            <erp-select [options]="warehouseOptions()" [value]="warehouseId()" (valueChange)="warehouseId.set($event); refresh()" ariaLabel="Warehouse" />
          </erp-form-field>
          <erp-form-field label="Date">
            <erp-input type="date" [value]="date()" (valueChange)="date.set($event); refresh()" ariaLabel="Date" />
          </erp-form-field>
        </div>
      </erp-card>
      @if (error(); as p) {
        <div class="note note-danger" role="alert"><strong>{{ p.title }}</strong> @if (p.detail) {<span>{{ p.detail }}</span>}</div>
      }
      @if (done(); as d) {
        <div class="note note-info" role="status" data-batch-done>
          <strong>Batch {{ d.doc_no }} made, cost {{ money(d.output_cost) }}</strong>
          <span>Yield {{ qty(d.yield_pct) }}%. {{ d.outputs.length > 1 ? d.outputs.length - 1 + ' by-product' + (d.outputs.length > 2 ? 's' : '') + ' came into stock.' : '' }}</span>
        </div>
      }
      <erp-card title="Ingredients" [flush]="true">
        <table class="erp-table" aria-label="Ingredients">
          <thead><tr><th>Ingredient</th><th class="num">By the formula</th><th>Lot</th><th class="num">Lot strength %</th><th class="num">Takes</th><th class="num">In stock</th><th></th></tr></thead>
          <tbody>
            @for (l of plan()?.lines ?? []; track l.item_id; let i = $index) {
              <tr>
                <td>{{ l.name }} <span class="muted">({{ l.code }})</span></td>
                <td class="num">{{ qty(l.standard) }} {{ l.uom }}@if (byStrength(l.potency_pct)) {<span class="muted"> at {{ qty(l.potency_pct) }}%</span>}</td>
                <td>{{ l.lot_no }}</td>
                <td class="num strength">
                  @if (l.lot_id && byStrength(l.potency_pct) && canSetStrength) {
                    <erp-decimal-input [value]="strengths()[i]" (valueChange)="setStrength(i, $event)" [precision]="2" [ariaLabel]="'Strength of ' + l.code" />
                    @if (strengthChanged(i)) {<button erp-button size="sm" type="button" [attr.data-save-strength]="l.code" (click)="saveStrength(i)">Save</button>}
                  } @else if (byStrength(l.lot_potency_pct)) {
                    {{ qty(l.lot_potency_pct) }}
                  }
                </td>
                <td class="num"><strong>{{ qty(l.need) }} {{ l.uom }}</strong></td>
                <td class="num">{{ qty(l.on_hand) }} {{ l.uom }}</td>
                <td>@if (isShort(l.short)) {<erp-badge tone="danger">{{ qty(l.short) }} {{ l.uom }} short</erp-badge>} @else {<erp-badge tone="success">Enough</erp-badge>}</td>
              </tr>
            } @empty {
              <tr><td colspan="7" class="muted">{{ loading() ? 'Working out the batch…' : 'Choose the product and the batch size.' }}</td></tr>
            }
          </tbody>
        </table>
      </erp-card>
      @if (plan(); as p) {
        <erp-card title="What came out">
          <div class="doc-head">
            <erp-form-field label="Made" hint="What the batch really gave. Left as the batch size, the yield is 100%.">
              <erp-decimal-input [(value)]="made" [precision]="3" ariaLabel="Made" />
            </erp-form-field>
            <erp-form-field label="Yield"><p class="yield" data-yield>{{ yield() }}%</p></erp-form-field>
            <erp-form-field label="Batch number" hint="Left empty, the next number is used.">
              <erp-input [(value)]="lotNo" ariaLabel="Batch number" />
            </erp-form-field>
            <erp-form-field label="Use by">
              <erp-input type="date" [(value)]="expiry" ariaLabel="Use by" />
            </erp-form-field>
          </div>
          @if (p.byproducts.length) {
            <table class="erp-table" aria-label="By-products">
              <thead><tr><th>Also comes out</th><th class="num">By the formula</th><th class="num">Weighed</th></tr></thead>
              <tbody>
                @for (b of p.byproducts; track b.item_id; let i = $index) {
                  <tr>
                    <td>{{ b.name }} <span class="muted">({{ b.code }})</span></td>
                    <td class="num">{{ qty(b.qty) }} {{ b.uom }}</td>
                    <td class="num weighed"><erp-decimal-input [value]="weighed()[i]" (valueChange)="setWeighed(i, $event)" [precision]="3" [ariaLabel]="'Weighed ' + b.code" /></td>
                  </tr>
                }
              </tbody>
            </table>
            <p class="muted">{{ methodNote(p.byproduct_method) }}</p>
          }
        </erp-card>
      }
    </div>
  `,
  styles: `
    .strength { width: 190px; white-space: nowrap; }
    .strength erp-decimal-input { display: inline-block; width: 100px; }
    .weighed { width: 160px; }
    .yield { margin: 0; font-size: 18px; font-weight: 600; }
    .note span { display: block; }
  `,
})
export class BatchPage {
  private readonly api = inject(ProcessApi);
  private readonly assembly = inject(AssemblyApi);
  protected readonly lookups = inject(LookupApi);
  private readonly ctx = inject(ContextStore);
  private readonly toast = inject(ToastService);
  protected readonly canSetStrength = inject(AuthStore).can('inventory.lot.edit');
  protected readonly itemLabel = itemLabel;
  protected readonly itemDetail = itemDetail;

  private readonly warehouses = signal<Warehouse[]>([]);
  protected readonly warehouseOptions = computed(() => warehouseOptionsFor(this.warehouses(), this.ctx.branchId()));
  protected readonly warehouseId = signal<string | null>(null);
  protected readonly date = signal(today());
  protected readonly item = signal<ItemRef | null>(null);
  protected readonly size = signal('');
  protected readonly made = signal('');
  protected readonly lotNo = signal('');
  protected readonly expiry = signal('');
  protected readonly plan = signal<BatchPlan | null>(null);
  protected readonly strengths = signal<string[]>([]);
  protected readonly weighed = signal<string[]>([]);
  protected readonly loading = signal(false);
  protected readonly making = signal(false);
  protected readonly error = signal<ProblemDetails | null>(null);
  protected readonly done = signal<TransformResult | null>(null);
  protected readonly yield = computed(() => yieldPct(this.size(), this.made()));
  private key = newIdempotencyKey();

  constructor() {
    this.lookups.warehouses().subscribe({
      next: (w) => {
        this.warehouses.set(w);
        this.warehouseId.set(this.warehouseOptions()[0]?.value ?? null);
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

  protected byStrength(v: string): boolean {
    return dec(v || '0').gt(0);
  }

  protected methodNote(method: string): string {
    if (method === 'share') return 'These share the batch cost with the product, by what each sells for.';
    if (method === 'net_realisable') return 'These come into stock at their sale price; the product carries the rest of the cost.';
    if (method === 'manual') return 'These come into stock at the value set on the formula; the product carries the rest of the cost.';
    return 'These come into stock at no cost; the product carries all of it.';
  }

  protected setStrength(i: number, v: string | null): void {
    this.strengths.update((s) => s.map((x, j) => (j === i ? (v ?? '') : x)));
  }

  protected strengthChanged(i: number): boolean {
    const l = this.plan()?.lines[i];
    return !!l && !dec(this.strengths()[i] || '0').eq(dec(l.lot_potency_pct || '0'));
  }

  protected setWeighed(i: number, v: string | null): void {
    this.weighed.update((s) => s.map((x, j) => (j === i ? (v ?? '') : x)));
  }

  /** Works the batch out again; keeps what the operator typed under "What came out". */
  protected refresh(): void {
    const wh = this.warehouseId();
    const item = this.item();
    if (!wh || !item || !dec(this.size() || '0').gt(0)) {
      this.plan.set(null);
      return;
    }
    this.loading.set(true);
    this.error.set(null);
    this.api.plan(wh, this.date(), item.id, this.size()).subscribe({
      next: (p) => {
        this.plan.set(p);
        this.strengths.set(p.lines.map((l) => (dec(l.lot_potency_pct || '0').gt(0) ? trimZeros(l.lot_potency_pct) : '')));
        this.weighed.set(p.byproducts.map((b) => trimZeros(b.qty)));
        this.loading.set(false);
      },
      error: (e: unknown) => {
        this.loading.set(false);
        this.plan.set(null);
        this.error.set(toProblem(e));
      },
    });
  }

  protected saveStrength(i: number): void {
    const l = this.plan()?.lines[i];
    if (!l?.lot_id) return;
    this.api.setPotency(l.lot_id, this.strengths()[i]).subscribe({
      next: () => {
        this.toast.success(`Lot ${l.lot_no}: strength saved`, 'The batch is worked out again.');
        this.refresh();
      },
      error: (e: unknown) => this.error.set(toProblem(e)),
    });
  }

  protected make(): void {
    const p = this.plan();
    const wh = this.warehouseId();
    const item = this.item();
    if (!p || !wh || this.making()) return;
    const problem = batchProblem(!!item, this.size(), this.made(), p.short);
    if (problem) {
      this.toast.warning('Not yet', problem);
      return;
    }
    this.making.set(true);
    this.error.set(null);
    const body = batchBody({ warehouseId: wh, date: this.date(), itemId: item!.id, size: this.size(), made: this.made(), lotNo: this.lotNo(), expiry: this.expiry() }, p.byproducts, this.weighed());
    this.assembly.assemble(body, this.key).subscribe({
      next: (r) => {
        this.making.set(false);
        this.key = newIdempotencyKey();
        this.done.set(r);
        this.toast.success(`Batch ${r.doc_no} made`, `Yield ${trimZeros(r.yield_pct)}%, cost ${formatMoney(r.output_cost)}.`);
        this.made.set('');
        this.lotNo.set('');
        this.refresh();
      },
      error: (e: unknown) => {
        this.making.set(false);
        const pr = toProblem(e);
        if (pr.status >= 400 && pr.status < 500) this.key = newIdempotencyKey();
        this.error.set(pr);
      },
    });
  }
}
