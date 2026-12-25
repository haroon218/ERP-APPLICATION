import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { LookupApi, PartyRef, Warehouse, partyDetail, partyLabel, warehouseOptionsFor } from '../../shared/data/lookup.api';
import { AutocompleteComponent, BadgeComponent, ButtonComponent, CardComponent, DecimalInputComponent, EmptyStateComponent, FormActionsComponent, FormFieldComponent, FormSectionComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent, SelectComponent, SkeletonComponent } from '../../shared/ui';
import { DayPipe } from '../../shared/pipes/format.pipes';
import { LINKS } from '../reports/link-style';
import { rfc3339 } from '../../shared/util/dates';
import { trimZeros } from '../../shared/util/doc-lines';
import { today } from '../../shared/util/load';
import { OpenSuggestions, ShopfloorApi, Suggestion, suggestionText } from './shopfloor.api';

/** What the toast says after a run; an empty plan is good news. */
function planned(n: number): string {
  return n === 0 ? 'Nothing to make or buy.' : `${n} ${n === 1 ? 'suggestion' : 'suggestions'}.`;
}

/**
 * Make → Planning (MRP, X8, ADR-0054): what to make and what to buy so that open sales orders, work orders and
 * reorder levels are covered, recipe level by level. Ticked suggestions become planned work orders and draft
 * purchase orders (one per vendor) in one step.
 */
@Component({
  selector: 'erp-mrp-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, AutocompleteComponent, BadgeComponent, ButtonComponent, CardComponent, DecimalInputComponent, FormFieldComponent, InputComponent, PageHeaderComponent, SelectComponent, FormActionsComponent, FormSectionComponent, EmptyStateComponent, SkeletonComponent, ProblemNoteComponent, DayPipe, RouterLink],
  template: `
    <erp-page-header title="Planning (MRP)" subtitle="What to make and what to buy to cover orders and reorder levels">
      @if (canRun) {<button erp-button variant="primary" type="button" data-run-mrp [loading]="running()" (click)="run()">Plan now</button>}
    </erp-page-header>
    <div class="doc-stack">
      <erp-problem-note [problem]="error()" />
      <erp-card [flush]="true">
        <div class="toolbar">
          <span class="muted">Plan from</span>
          <erp-input class="day" type="date" [(value)]="date" ariaLabel="Plan from" />
          <span class="muted">for</span>
          <erp-decimal-input class="days" [(value)]="horizon" [precision]="0" suffix="days" ariaLabel="Look ahead days" />
          <span class="muted end">@if (plan().run_date) {Last plan for {{ plan().run_date! | day }}, made {{ plan().ran_at | date: 'medium' }}} @else {Orders due within these days count}</span>
        </div>
      </erp-card>
      @if (plan().suggestions.length) {
        <div class="kpis">
          <div><b>{{ count().make }}</b><span>To make</span></div>
          <div><b>{{ count().buy }}</b><span>To buy</span></div>
          <div [class.bad]="count().late"><b>{{ count().late }}</b><span>Already late</span></div>
          <div [class.warn]="count().noVendor"><b>{{ count().noVendor }}</b><span>To buy, no usual vendor</span></div>
        </div>
      }
      <erp-card title="Suggestions" subtitle="Ticked lines become planned work orders and draft purchase orders, one for each vendor." [flush]="true">
        @if (loading()) {
          <div class="pad"><erp-skeleton [lines]="4" height="24px" /></div>
        } @else if (!plan().suggestions.length) {
          <erp-empty-state [title]="plan().run_id ? 'Nothing left to make or buy' : 'No plan yet'" [message]="plan().run_id ? 'Orders, work orders and reorder levels are covered by the last plan.' : 'Plan now to see what is short, recipe level by level.'">
            @if (canRun) {<button erp-button type="button" [loading]="running()" (click)="run()">{{ plan().run_id ? 'Plan again' : 'Plan now' }}</button>}
          </erp-empty-state>
        } @else {
          <div class="wide">
            <table class="erp-table" aria-label="Suggestions">
              <thead><tr><th><input type="checkbox" aria-label="Tick all" [checked]="allTicked()" (change)="tickAll($any($event.target).checked)" /></th><th>Do</th><th>Item</th><th class="num">Qty</th><th class="num">Short by</th><th>Order by</th><th>Needed by</th></tr></thead>
              <tbody>
                @for (s of plan().suggestions; track s.id) {
                  <tr>
                    <td><input type="checkbox" [attr.aria-label]="'Tick ' + s.item_name" [checked]="ticked().has(s.id)" (change)="tick(s.id, $any($event.target).checked)" /></td>
                    <td><erp-badge [tone]="s.late ? 'danger' : s.kind === 'produce' ? 'info' : 'neutral'">{{ text(s) }}</erp-badge></td>
                    <td><a [routerLink]="['/items', s.item_id]">{{ s.item_name }}</a></td>
                    <td class="num">{{ qty(s.qty) }}</td>
                    <td class="num">{{ qty(s.net_qty) }}</td>
                    <td>{{ s.order_date | day }}</td>
                    <td>{{ s.need_date | day }}</td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        }
      </erp-card>
      @if (plan().suggestions.length && canConvert) {
        <erp-card [flush]="true">
          <erp-form-section title="Turn into orders" help="Nothing is posted: work orders start as planned, purchase orders as drafts.">
            <erp-form-field label="Warehouse"><erp-select [options]="warehouseOptions()" [(value)]="warehouseId" ariaLabel="Warehouse" /></erp-form-field>
            @if (needsVendor()) {
              <erp-form-field label="Buy from" [required]="true" hint="For the ticked items with no usual vendor.">
                <erp-autocomplete [search]="lookups.searchVendors" [display]="partyLabel" [detail]="partyDetail" [(selected)]="vendor" placeholder="Type the vendor" ariaLabel="Buy from" />
              </erp-form-field>
            }
          </erp-form-section>
        </erp-card>
        <erp-form-actions>
          <span form-info>{{ ticked().size }} of {{ plan().suggestions.length }} ticked</span>
          <button erp-button variant="primary" type="button" data-convert [loading]="converting()" [disabled]="!ticked().size" (click)="convert()">Make orders ({{ ticked().size }})</button>
        </erp-form-actions>
      }
      @if (made().length) {
        <erp-card title="Orders made" [flush]="true"><ul class="rows">@for (o of made(); track o.id) {<li><a [routerLink]="o.route">{{ o.doc_no }}</a><span class="muted">{{ o.kind }}</span></li>}</ul></erp-card>
      }
    </div>
  `,
  styles: [LINKS, `
    .day { width: 150px; }
    .days { width: 110px; }
    .pad { padding: 12px 18px; }
    .wide { overflow-x: auto; }
  `],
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
  protected readonly count = computed(() => {
    const s = this.plan().suggestions;
    const buy = s.filter((x) => x.kind === 'purchase');
    return { make: s.length - buy.length, buy: buy.length, late: s.filter((x) => x.late).length, noVendor: buy.filter((x) => !x.vendor_id).length };
  });
  protected readonly loading = signal(true);
  protected readonly made = signal<{ id: string; doc_no: string; kind: string; route: string }[]>([]);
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
    this.api.openSuggestions().subscribe({
      next: (p) => {
        this.loading.set(false);
        this.show(p);
      },
      error: (e: unknown) => {
        this.loading.set(false);
        this.error.set(toProblem(e));
      },
    });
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
        this.toast.success('Plan made', planned(r.suggestions?.length ?? 0));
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
          this.made.set([
            ...r.work_orders.map((w) => ({ ...w, kind: 'Work order', route: `/make/work-orders/${w.id}` })),
            ...r.purchase_orders.map((o) => ({ ...o, kind: 'Purchase order, draft', route: `/purchase/orders/${o.id}` })),
          ]);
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
