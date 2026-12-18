import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { DatePipe } from '@angular/common';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { LookupApi, PartyRef, Warehouse, partyDetail, partyLabel, warehouseOptionsFor } from '../../shared/data/lookup.api';
import { AutocompleteComponent, BadgeComponent, ButtonComponent, CardComponent, DecimalInputComponent, FormFieldComponent, InputComponent, PageHeaderComponent, SelectComponent } from '../../shared/ui';
import { rfc3339 } from '../../shared/util/dates';
import { trimZeros } from '../../shared/util/doc-lines';
import { today } from '../../shared/util/load';
import { OpenSuggestions, ShopfloorApi, Suggestion, suggestionText } from './shopfloor.api';

/**
 * Make → Planning (MRP, X8, ADR-0054): what to make and what to buy so that open sales orders, work orders and
 * reorder levels are covered, recipe level by level. Ticked suggestions become planned work orders and draft
 * purchase orders (one per vendor) in one step.
 */
@Component({
  selector: 'erp-mrp-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, AutocompleteComponent, BadgeComponent, ButtonComponent, CardComponent, DecimalInputComponent, FormFieldComponent, InputComponent, PageHeaderComponent, SelectComponent],
  template: `
    <erp-page-header title="Planning (MRP)" subtitle="What to make and what to buy to cover orders and reorder levels.">
      @if (canRun) {<button erp-button variant="primary" type="button" data-run-mrp [loading]="running()" (click)="run()">Plan now</button>}
    </erp-page-header>
    <div class="doc-stack">
      <erp-card>
        <div class="doc-head">
          <erp-form-field label="Plan from"><erp-input type="date" [(value)]="date" ariaLabel="Plan from" /></erp-form-field>
          <erp-form-field label="Look ahead (days)" hint="Orders due within this many days count."><erp-decimal-input [(value)]="horizon" [precision]="0" ariaLabel="Look ahead days" /></erp-form-field>
        </div>
        @if (plan().run_date) {<p class="muted">Last plan for {{ plan().run_date }}, made {{ plan().ran_at | date: 'medium' }}.</p>}
      </erp-card>
      @if (error(); as p) {<div class="note note-danger" role="alert"><strong>{{ p.title }}</strong> @if (p.detail) {<span>{{ p.detail }}</span>}</div>}
      <erp-card title="Suggestions" [flush]="true">
        <table class="erp-table" aria-label="Suggestions">
          <thead><tr><th><input type="checkbox" aria-label="Tick all" [checked]="allTicked()" (change)="tickAll($any($event.target).checked)" /></th><th>Do</th><th>Item</th><th class="num">Qty</th><th class="num">Short by</th><th>Order by</th><th>Needed by</th></tr></thead>
          <tbody>
            @for (s of plan().suggestions; track s.id) {
              <tr>
                <td><input type="checkbox" [attr.aria-label]="'Tick ' + s.item_name" [checked]="ticked().has(s.id)" (change)="tick(s.id, $any($event.target).checked)" /></td>
                <td><erp-badge [tone]="s.late ? 'danger' : s.kind === 'produce' ? 'info' : 'neutral'">{{ text(s) }}</erp-badge></td>
                <td>{{ s.item_name }}</td>
                <td class="num">{{ qty(s.qty) }}</td>
                <td class="num">{{ qty(s.net_qty) }}</td>
                <td>{{ s.order_date | date: 'mediumDate' }}</td>
                <td>{{ s.need_date | date: 'mediumDate' }}</td>
              </tr>
            } @empty {
              <tr><td colspan="7" class="muted">{{ plan().run_id ? 'Nothing left to make or buy from the last plan.' : 'No plan yet. Plan now to see what to make and buy.' }}</td></tr>
            }
          </tbody>
        </table>
        @if (plan().suggestions.length && canConvert) {
          <div class="foot doc-head">
            <erp-form-field label="Warehouse"><erp-select [options]="warehouseOptions()" [(value)]="warehouseId" ariaLabel="Warehouse" /></erp-form-field>
            @if (needsVendor()) {
              <erp-form-field label="Buy from" hint="For items with no usual vendor.">
                <erp-autocomplete [search]="lookups.searchVendors" [display]="partyLabel" [detail]="partyDetail" [(selected)]="vendor" ariaLabel="Buy from" />
              </erp-form-field>
            }
            <div><button erp-button variant="primary" type="button" data-convert [loading]="converting()" [disabled]="!ticked().size" (click)="convert()">Make orders ({{ ticked().size }})</button></div>
          </div>
        }
      </erp-card>
    </div>
  `,
  styles: `
    .foot { padding: var(--sp-3); align-items: end; }
    .note span { display: block; }
  `,
})
export class MrpPage {
  private readonly api = inject(ShopfloorApi);
  protected readonly lookups = inject(LookupApi);
  private readonly ctx = inject(ContextStore);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);
  protected readonly canRun = this.auth.can('mfg.mrp.run');
  protected readonly canConvert = this.auth.can('mfg.mrp.convert');
  protected readonly partyLabel = partyLabel;
  protected readonly partyDetail = partyDetail;

  protected readonly date = signal(today());
  protected readonly horizon = signal('30');
  protected readonly plan = signal<OpenSuggestions>({ run_id: null, run_date: null, ran_at: null, suggestions: [] });
  protected readonly ticked = signal<Set<string>>(new Set());
  protected readonly allTicked = computed(() => this.plan().suggestions.length > 0 && this.ticked().size === this.plan().suggestions.length);
  protected readonly needsVendor = computed(() => this.plan().suggestions.some((s) => this.ticked().has(s.id) && s.kind === 'purchase' && !s.vendor_id));
  private readonly warehouses = signal<Warehouse[]>([]);
  protected readonly warehouseOptions = computed(() => warehouseOptionsFor(this.warehouses(), this.ctx.branchId()));
  protected readonly warehouseId = signal<string | null>(null);
  protected readonly vendor = signal<PartyRef | null>(null);
  protected readonly running = signal(false);
  protected readonly converting = signal(false);
  protected readonly error = signal<ProblemDetails | null>(null);

  constructor() {
    this.lookups.warehouses().subscribe({
      next: (w) => {
        this.warehouses.set(w);
        this.warehouseId.set(this.warehouseOptions()[0]?.value ?? null);
      },
      error: () => this.warehouses.set([]),
    });
    effect(() => {
      if (this.ctx.companyId()) untracked(() => this.load());
    });
  }

  protected text(s: Suggestion): string {
    return suggestionText(s);
  }

  protected qty(v: string): string {
    return trimZeros(v);
  }

  protected load(): void {
    this.api.openSuggestions().subscribe({ next: (p) => this.show(p), error: (e: unknown) => this.error.set(toProblem(e)) });
  }

  private show(p: OpenSuggestions): void {
    this.plan.set({ ...p, suggestions: p.suggestions ?? [] });
    this.ticked.set(new Set((p.suggestions ?? []).map((s) => s.id)));
  }

  protected tick(id: string, on: boolean): void {
    this.ticked.update((t) => {
      const n = new Set(t);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });
  }

  protected tickAll(on: boolean): void {
    this.ticked.set(on ? new Set(this.plan().suggestions.map((s) => s.id)) : new Set());
  }

  protected run(): void {
    this.running.set(true);
    this.error.set(null);
    this.api.runMrp(rfc3339(this.date()), Number(this.horizon() || '30')).subscribe({
      next: (r) => {
        this.running.set(false);
        this.toast.success('Plan made', `${r.suggestions.length} ${r.suggestions.length === 1 ? 'suggestion' : 'suggestions'}.`);
        this.load();
      },
      error: (e: unknown) => {
        this.running.set(false);
        this.error.set(toProblem(e));
      },
    });
  }

  protected convert(): void {
    if (this.needsVendor() && !this.vendor()) {
      this.toast.warning('Choose who to buy from', 'Some items have no usual vendor.');
      return;
    }
    this.converting.set(true);
    this.error.set(null);
    this.api
      .convert({ suggestion_ids: [...this.ticked()], date: rfc3339(today()), warehouse_id: this.warehouseId() ?? undefined, vendor_id: this.vendor()?.id })
      .subscribe({
        next: (r) => {
          this.converting.set(false);
          const parts = [
            r.work_orders.length ? `Work orders ${r.work_orders.map((w) => w.doc_no).join(', ')}` : '',
            r.purchase_orders.length ? `purchase orders ${r.purchase_orders.map((p) => p.doc_no).join(', ')}` : '',
          ].filter(Boolean);
          this.toast.success('Orders made', parts.join('; ') + '.');
          this.load();
        },
        error: (e: unknown) => {
          this.converting.set(false);
          this.error.set(toProblem(e));
        },
      });
  }
}
