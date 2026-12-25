import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { forkJoin, of } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { translator } from '../../core/i18n/translator';
import { ToastService } from '../../core/notify/toast.service';
import { Category, ItemRef, LookupApi, itemDetail, itemLabel } from '../../shared/data/lookup.api';
import {
  AutocompleteComponent,
  ButtonComponent,
  CardComponent,
  DecimalInputComponent,
  DialogComponent,
  FormFieldComponent,
  IconComponent,
  InputComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
} from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { loadState } from '../../shared/util/load';
import { WEEKDAYS } from './deals.api';
import { PROMO_KINDS, PromoDraft, PromoKind, PromotionRow, PromotionsApi, blankPromo, promoBody, promoOffer, promoProblem, promoToDraft } from './promotions.api';
import { CustomerGroup, PartiesApi } from '../parties/parties.api';

/**
 * Settings → Promotions (X1, ADR-0047): % or amount off, buy X get Y free, and mix and match (any N of the chosen
 * items for a price), on items or whole categories, for dates, weekdays and hours (happy hour). The till applies the
 * best one to each line by itself; promotions do not stack and need no supervisor.
 */
@Component({
  selector: 'erp-promotions-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    TranslocoPipe,
    AutocompleteComponent,
    ButtonComponent,
    CardComponent,
    DecimalInputComponent,
    DialogComponent,
    IconComponent,
    FormFieldComponent,
    InputComponent,
    PageHeaderComponent,
    ProblemNoteComponent,
    DataGridComponent,
  ],
  styles: `
    h3 { margin: var(--sp-5) 0 var(--sp-3); font-size: 14px; font-weight: 600; }
    .two { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: var(--sp-4); }
    .gap { margin-top: var(--sp-4); }
    .kinds { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: var(--sp-2); }
    .kinds button, .pick button { min-height: 36px; padding: 0 var(--sp-3); border: 1px solid var(--border-strong); border-radius: var(--r-md); background: var(--surface); color: inherit; font: inherit; cursor: pointer; }
    .kinds button { text-align: start; font-weight: 550; }
    .kinds button[aria-pressed='true'], .pick button[aria-pressed='true'] { border-color: var(--brand-500); background: var(--brand-50); color: var(--brand-600); font-weight: 600; }
    .pick, .chips { display: flex; flex-wrap: wrap; gap: 6px; }
    .chips { margin-top: var(--sp-2); }
    .chip { display: inline-flex; align-items: center; background: var(--surface-2); border-radius: 999px; padding-inline-start: 12px; font-size: 13px; }
    .chip button { width: 36px; height: 36px; border: 0; background: none; color: inherit; cursor: pointer; }
    .lbl { margin: var(--sp-4) 0 6px; font-weight: 550; font-size: 13px; }
    .foot { display: flex; justify-content: flex-end; gap: var(--sp-2); }
    .foot .start { margin-inline-end: auto; }
  `,
  template: `
    <erp-page-header [title]="'settings.promotions.title' | transloco" [subtitle]="'settings.promotions.subtitle' | transloco">
      @if (canCreate) {<button erp-button variant="primary" type="button" data-new-promotion (click)="start()"><erp-icon name="plus" [size]="16" />{{ 'settings.promotions.add' | transloco }}</button>}
    </erp-page-header>
    <erp-card [flush]="true">
      <div class="toolbar">
        <erp-input class="search" type="search" [(value)]="find" [placeholder]="'settings.promotions.search' | transloco" [ariaLabel]="'settings.promotions.search' | transloco" />
        <div class="end seg" role="group" [attr.aria-label]="'settings.field.status' | transloco">
          <button type="button" [attr.aria-pressed]="!showAll()" (click)="showAll.set(false)">{{ 'settings.promotions.on2' | transloco }}</button>
          <button type="button" [attr.aria-pressed]="showAll()" (click)="showAll.set(true)">{{ 'settings.promotions.all' | transloco }}</button>
        </div>
      </div>
      <erp-data-grid
        [columns]="columns()"
        [rows]="shown()"
        [loading]="list.loading()"
        [error]="list.error()"
        [emptyTitle]="(find() || list.data()?.length ? 'settings.promotions.none' : 'settings.promotions.empty') | transloco"
        (retry)="load()"
        (rowClick)="edit($event)"
      >
        @if (canCreate) {<button grid-empty-action erp-button variant="primary" type="button" (click)="start()">{{ 'settings.promotions.add' | transloco }}</button>}
      </erp-data-grid>
    </erp-card>

    <erp-dialog [title]="(v().id ? 'settings.promotions.edit' : 'settings.promotions.add') | transloco" [side]="true" width="600px" [(visible)]="open">
      <erp-form-field [label]="'settings.promotions.name' | transloco" [required]="true">
        <erp-input [value]="v().name" (valueChange)="set({ name: $event })" [ariaLabel]="'settings.promotions.name' | transloco" />
      </erp-form-field>
      <h3>{{ 'settings.promotions.offer' | transloco }}</h3>
      <div class="kinds" role="group" [attr.aria-label]="'settings.promotions.kind' | transloco">
        @for (k of kinds; track k) {
          <button type="button" [attr.aria-pressed]="v().kind === k" (click)="setKind(k)" [attr.data-kind]="k">{{ 'settings.promotions.kinds.' + k | transloco }}</button>
        }
      </div>
      <div class="two gap">
        @switch (v().kind) {
          @case ('buy_x_get_y') {
            <erp-form-field [label]="'settings.promotions.buy' | transloco" [required]="true">
              <erp-decimal-input [precision]="0" [value]="v().buy" (valueChange)="set({ buy: $event })" [ariaLabel]="'settings.promotions.buy' | transloco" />
            </erp-form-field>
            <erp-form-field [label]="'settings.promotions.get' | transloco" [required]="true">
              <erp-decimal-input [precision]="0" [value]="v().get" (valueChange)="set({ get: $event })" [ariaLabel]="'settings.promotions.get' | transloco" />
            </erp-form-field>
          }
          @case ('mix_match') {
            <erp-form-field [label]="'settings.promotions.size' | transloco" [required]="true" [hint]="'settings.promotions.sizeHint' | transloco">
              <erp-decimal-input [precision]="0" [value]="v().size" (valueChange)="set({ size: $event })" [ariaLabel]="'settings.promotions.size' | transloco" />
            </erp-form-field>
            <erp-form-field [label]="'settings.promotions.setPrice' | transloco" [required]="true">
              <erp-decimal-input [precision]="2" [value]="v().value" (valueChange)="set({ value: $event })" [ariaLabel]="'settings.promotions.setPrice' | transloco" />
            </erp-form-field>
          }
          @default {
            <erp-form-field [label]="(v().kind === 'percent' ? 'settings.promotions.percent' : 'settings.promotions.amount') | transloco" [required]="true">
              <erp-decimal-input [precision]="2" [value]="v().value" (valueChange)="set({ value: $event })" [suffix]="v().kind === 'percent' ? '%' : ''" [ariaLabel]="(v().kind === 'percent' ? 'settings.promotions.percent' : 'settings.promotions.amount') | transloco" />
            </erp-form-field>
          }
        }
        @if (v().kind !== 'mix_match') {
          <erp-form-field [label]="'settings.promotions.minQty' | transloco" [hint]="'settings.promotions.optional' | transloco">
            <erp-decimal-input [precision]="3" [value]="v().min_qty" (valueChange)="set({ min_qty: $event })" [ariaLabel]="'settings.promotions.minQty' | transloco" />
          </erp-form-field>
        }
      </div>
      <h3>{{ 'settings.promotions.on' | transloco }}</h3>
      <erp-form-field [label]="'settings.promotions.items' | transloco" [hint]="'settings.promotions.itemsHint' | transloco">
        <erp-autocomplete [search]="lookups.searchItems" [display]="itemLabel" [detail]="itemDetail" [selected]="box()" (picked)="addItem($event)" [ariaLabel]="'settings.promotions.items' | transloco" />
      </erp-form-field>
      <div class="chips">
        @for (it of v().items; track it.id) {
          <span class="chip" data-item>{{ it.name }} <button type="button" (click)="dropItem(it.id)" [attr.aria-label]="'settings.promotions.remove' | transloco: { name: it.name }"><erp-icon name="x" [size]="14" /></button></span>
        }
      </div>
      @if (categories().length) {
        <p class="lbl">{{ 'settings.promotions.categories' | transloco }}</p>
        <div class="pick" role="group" [attr.aria-label]="'settings.promotions.categories' | transloco">
          @for (c of categories(); track c.id) {
            <button type="button" [attr.aria-pressed]="v().category_ids.includes(c.id)" (click)="toggleCategory(c.id)">{{ c.name }}</button>
          }
        </div>
      }
      @if (groups().length) {
        <p class="lbl">{{ 'settings.promotions.groups' | transloco }}</p>
        <div class="pick" role="group" data-groups [attr.aria-label]="'settings.promotions.groups' | transloco">
          @for (g of groups(); track g.id) {
            <button type="button" [attr.aria-pressed]="v().group_ids.includes(g.id)" (click)="toggleGroup(g.id)">{{ g.name }}</button>
          }
        </div>
      }
      <h3>{{ 'settings.promotions.when' | transloco }}</h3>
      <div class="pick" role="group" [attr.aria-label]="'settings.promotions.days' | transloco">
        @for (d of weekdays; track d; let i = $index) {
          <button type="button" [attr.aria-pressed]="dayOn(i)" (click)="toggleDay(i)">{{ d }}</button>
        }
      </div>
      <div class="two gap">
        <erp-form-field [label]="'settings.promotions.from' | transloco">
          <erp-input type="date" [value]="v().valid_from" (valueChange)="set({ valid_from: $event })" [ariaLabel]="'settings.promotions.from' | transloco" />
        </erp-form-field>
        <erp-form-field [label]="'settings.promotions.to' | transloco">
          <erp-input type="date" [value]="v().valid_to" (valueChange)="set({ valid_to: $event })" [ariaLabel]="'settings.promotions.to' | transloco" />
        </erp-form-field>
        <erp-form-field [label]="'settings.promotions.startTime' | transloco" [hint]="'settings.promotions.hoursHint' | transloco">
          <erp-input type="time" [value]="v().from_time" (valueChange)="set({ from_time: $event })" [ariaLabel]="'settings.promotions.startTime' | transloco" />
        </erp-form-field>
        <erp-form-field [label]="'settings.promotions.endTime' | transloco">
          <erp-input type="time" [value]="v().to_time" (valueChange)="set({ to_time: $event })" [ariaLabel]="'settings.promotions.endTime' | transloco" />
        </erp-form-field>
        <erp-form-field [label]="'settings.promotions.priority' | transloco" [hint]="'settings.promotions.priorityHint' | transloco">
          <erp-decimal-input [precision]="0" [value]="v().priority" (valueChange)="set({ priority: $event })" [ariaLabel]="'settings.promotions.priority' | transloco" />
        </erp-form-field>
      </div>
      @if (tried() && problem(); as p) {
        <div class="note note-warning gap" role="alert">{{ 'settings.promotions.problems.' + p | transloco }}</div>
      }
      <erp-problem-note [problem]="saveError()" />
      <div dialog-footer class="foot">
        @if (v().id && canEdit) {
          <button class="start" erp-button type="button" [disabled]="saving()" (click)="toggleActive()">{{ (editingActive() ? 'settings.promotions.switchOff' : 'settings.promotions.switchOn') | transloco }}</button>
        }
        <button erp-button type="button" (click)="open.set(false)">{{ 'common.cancel' | transloco }}</button>
        @if (v().id ? canEdit : canCreate) {
          <button erp-button variant="primary" type="button" data-save-promotion [loading]="saving()" (click)="save()">{{ 'common.save' | transloco }}</button>
        }
      </div>
    </erp-dialog>
  `,
})
export class PromotionsPage {
  private readonly api = inject(PromotionsApi);
  private readonly ctx = inject(ContextStore);
  private readonly toast = inject(ToastService);
  protected readonly lookups = inject(LookupApi);
  private readonly parties = inject(PartiesApi);
  private readonly t = translator('settings');

  protected readonly kinds = PROMO_KINDS;
  protected readonly weekdays = WEEKDAYS;
  protected readonly itemLabel = itemLabel;
  protected readonly itemDetail = itemDetail;
  protected readonly list = loadState<PromotionRow[]>();
  protected readonly categories = signal<Category[]>([]);
  protected readonly groups = signal<CustomerGroup[]>([]);
  protected readonly v = signal<PromoDraft>(blankPromo());
  private readonly auth = inject(AuthStore);
  protected readonly canCreate = this.auth.can('inventory.promotion.create');
  protected readonly canEdit = this.auth.can('inventory.promotion.edit');
  protected readonly open = signal(false);
  protected readonly tried = signal(false);
  protected readonly box = signal<ItemRef | null>(null);
  protected readonly find = signal('');
  protected readonly showAll = signal(false);
  protected readonly shown = computed(() => {
    const q = this.find().trim().toLowerCase();
    return (this.list.data() ?? []).filter((p) => (this.showAll() || p.is_active) && (!q || p.name.toLowerCase().includes(q)));
  });
  protected readonly saving = signal(false);
  protected readonly saveError = signal<ProblemDetails | null>(null);
  protected readonly problem = computed(() => promoProblem(this.v()));
  protected readonly editingActive = computed(() => this.list.data()?.find((p) => p.id === this.v().id)?.is_active ?? true);

  protected readonly columns = computed<GridColumn<PromotionRow>[]>(() => {
    const t = this.t();
    const cats = new Map(this.categories().map((c) => [c.id, c.name]));
    return [
      { field: 'name', header: t('settings.promotions.name') },
      { field: 'kind', header: t('settings.promotions.offer'), width: '180px', format: (p) => { const o = promoOffer(p); return t('settings.promotions.' + o.key, o.params); } },
      {
        field: 'rule',
        header: t('settings.promotions.on'),
        format: (p) => {
          const parts: string[] = [];
          if (p.rule.item_ids?.length) parts.push(p.rule.item_ids.length === 1 ? t('settings.promotions.oneItem') : t('settings.promotions.nItems', { n: p.rule.item_ids.length }));
          for (const id of p.rule.category_ids ?? []) parts.push(cats.get(id) ?? '?');
          const groups = new Map(this.groups().map((g) => [g.id, g.name]));
          const only = (p.rule.customer_group_ids ?? []).map((id) => groups.get(id) ?? '?');
          if (only.length) return (parts.length ? parts.join(', ') : t('settings.promotions.everything')) + ' · ' + t('settings.promotions.onlyFor', { groups: only.join(', ') });
          return parts.length ? parts.join(', ') : t('settings.promotions.everything');
        },
      },
      {
        field: 'valid_to',
        header: t('settings.promotions.when'),
        width: '200px',
        format: (p) => {
          const bits: string[] = [];
          if (p.rule.days && p.rule.days !== 127) bits.push(WEEKDAYS.filter((_, i) => p.rule.days! & (1 << i)).join(' '));
          if (p.rule.from_time) bits.push(`${p.rule.from_time}–${p.rule.to_time}`);
          if (p.valid_to) bits.push(t('settings.promotions.until', { date: p.valid_to.slice(0, 10) }));
          return bits.join(' · ') || t('settings.promotions.always');
        },
      },
      {
        field: 'is_active',
        header: t('settings.field.status'),
        width: '120px',
        type: 'badge',
        format: (p) => t(p.is_active ? 'settings.registers.active' : 'settings.registers.inactive'),
        tone: (p) => (p.is_active ? 'success' : 'neutral'),
      },
    ];
  });

  constructor() {
    effect(() => {
      if (this.ctx.companyId()) untracked(() => this.load());
    });
  }

  protected load(): void {
    this.list.run(this.api.list());
    this.lookups.categories().subscribe({ next: (c) => this.categories.set(c), error: () => this.categories.set([]) });
    this.parties.customerGroups().subscribe({ next: (g) => this.groups.set(g), error: () => this.groups.set([]) });
  }

  /** Days are a bit mask, Monday = bit 0 (templates have no bitwise operators). */
  protected dayOn(i: number): boolean {
    return (this.v().days & (1 << i)) !== 0;
  }

  protected toggleDay(i: number): void {
    this.set({ days: this.v().days ^ (1 << i) });
  }

  protected set(patch: Partial<PromoDraft>): void {
    this.v.update((v) => ({ ...v, ...patch }));
  }

  protected setKind(kind: PromoKind): void {
    this.set({ kind, value: '' });
  }

  /** Adds the picked item and empties the search box for the next one. */
  protected addItem(it: ItemRef): void {
    this.box.set(it);
    setTimeout(() => this.box.set(null));
    if (!this.v().items.some((x) => x.id === it.id)) this.set({ items: [...this.v().items, it] });
  }

  protected dropItem(id: string): void {
    this.set({ items: this.v().items.filter((x) => x.id !== id) });
  }

  protected toggleGroup(id: string): void {
    const on = this.v().group_ids;
    this.set({ group_ids: on.includes(id) ? on.filter((x) => x !== id) : [...on, id] });
  }

  protected toggleCategory(id: string): void {
    const on = this.v().category_ids;
    this.set({ category_ids: on.includes(id) ? on.filter((x) => x !== id) : [...on, id] });
  }

  protected start(): void {
    this.v.set(blankPromo());
    this.saveError.set(null);
    this.tried.set(false);
    this.open.set(true);
  }

  protected edit(p: PromotionRow): void {
    this.saveError.set(null);
    const ids = p.rule.item_ids ?? [];
    (ids.length ? forkJoin(ids.map((id) => this.lookups.item(id))) : of([] as ItemRef[])).subscribe({
      next: (items) => {
        this.v.set(promoToDraft(p, items));
        this.tried.set(false);
        this.open.set(true);
      },
      error: (e: unknown) => this.toast.problem(toProblem(e)),
    });
  }

  protected toggleActive(): void {
    const id = this.v().id;
    if (!id) return;
    this.api.setActive(id, !this.editingActive()).subscribe({
      next: () => {
        this.open.set(false);
        this.load();
      },
      error: (e: unknown) => this.saveError.set(toProblem(e)),
    });
  }

  protected save(): void {
    const d = this.v();
    this.tried.set(true);
    if (this.saving() || promoProblem(d)) return;
    this.saving.set(true);
    this.saveError.set(null);
    this.api.save(d.id, promoBody(d)).subscribe({
      next: (p) => {
        this.toast.success(this.t()('settings.promotions.saved', { name: p.name }));
        this.saving.set(false);
        this.open.set(false);
        this.load();
      },
      error: (e: unknown) => {
        this.saveError.set(toProblem(e));
        this.saving.set(false);
      },
    });
  }
}
