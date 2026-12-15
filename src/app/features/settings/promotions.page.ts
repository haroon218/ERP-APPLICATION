import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { forkJoin, of } from 'rxjs';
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
  FormFieldComponent,
  InputComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
} from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { loadState } from '../../shared/util/load';
import { WEEKDAYS } from './deals.api';
import { PROMO_KINDS, PromoDraft, PromoKind, PromotionRow, PromotionsApi, blankPromo, promoBody, promoOffer, promoProblem, promoToDraft } from './promotions.api';
import { CustomerGroup, PartiesApi } from '../parties/parties.api';
import { SETTINGS_FORM_STYLES } from './settings-shared';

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
    FormFieldComponent,
    InputComponent,
    PageHeaderComponent,
    ProblemNoteComponent,
    DataGridComponent,
  ],
  styles: [
    SETTINGS_FORM_STYLES,
    `.table-actions { display: flex; gap: var(--sp-2); justify-content: flex-end; margin-top: var(--sp-3); }
     .kinds, .days, .cats { display: flex; flex-wrap: wrap; gap: var(--sp-2); }
     .kinds label, .days label, .cats label { display: inline-flex; gap: 4px; align-items: center; border: 1px solid var(--color-border, #e5e7eb); border-radius: 6px; padding: 4px 8px; }
     .chips { display: flex; flex-wrap: wrap; gap: var(--sp-2); margin-top: var(--sp-2); }
     .chip { display: inline-flex; gap: 6px; align-items: center; background: var(--surface-2, #f3f4f6); border-radius: 999px; padding: 2px 10px; }
     .chip button { border: 0; background: none; cursor: pointer; font-size: 14px; }
     .date, .time { height: 36px; }
     .scope { margin-top: var(--sp-3); }`,
  ],
  template: `
    <erp-page-header [title]="'settings.promotions.title' | transloco" [subtitle]="'settings.promotions.subtitle' | transloco" />
    <div class="doc-stack">
      <erp-card [title]="(v().id ? 'settings.promotions.edit' : 'settings.promotions.add') | transloco">
        <div class="doc-head">
          <erp-form-field [label]="'settings.promotions.name' | transloco" [required]="true">
            <erp-input [value]="v().name" (valueChange)="set({ name: $event })" [ariaLabel]="'settings.promotions.name' | transloco" />
          </erp-form-field>
          <erp-form-field [label]="'settings.promotions.kind' | transloco">
            <span class="kinds" role="radiogroup" [attr.aria-label]="'settings.promotions.kind' | transloco">
              @for (k of kinds; track k) {
                <label><input type="radio" name="pkind" [checked]="v().kind === k" (change)="setKind(k)" [attr.data-kind]="k" /> {{ 'settings.promotions.kinds.' + k | transloco }}</label>
              }
            </span>
          </erp-form-field>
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
          <erp-form-field [label]="'settings.promotions.from' | transloco" [hint]="'settings.promotions.optional' | transloco">
            <input class="date" type="date" [value]="v().valid_from" (change)="set({ valid_from: $any($event.target).value })" [attr.aria-label]="'settings.promotions.from' | transloco" />
          </erp-form-field>
          <erp-form-field [label]="'settings.promotions.to' | transloco" [hint]="'settings.promotions.optional' | transloco">
            <input class="date" type="date" [value]="v().valid_to" (change)="set({ valid_to: $any($event.target).value })" [attr.aria-label]="'settings.promotions.to' | transloco" />
          </erp-form-field>
          <erp-form-field [label]="'settings.promotions.hours' | transloco" [hint]="'settings.promotions.hoursHint' | transloco">
            <span class="kinds">
              <input class="time" type="time" [value]="v().from_time" (change)="set({ from_time: $any($event.target).value })" [attr.aria-label]="'settings.promotions.startTime' | transloco" />
              <input class="time" type="time" [value]="v().to_time" (change)="set({ to_time: $any($event.target).value })" [attr.aria-label]="'settings.promotions.endTime' | transloco" />
            </span>
          </erp-form-field>
          <erp-form-field [label]="'settings.promotions.priority' | transloco" [hint]="'settings.promotions.priorityHint' | transloco">
            <erp-decimal-input [precision]="0" [value]="v().priority" (valueChange)="set({ priority: $event })" [ariaLabel]="'settings.promotions.priority' | transloco" />
          </erp-form-field>
        </div>
        <div class="days" role="group" [attr.aria-label]="'settings.promotions.days' | transloco">
          @for (d of weekdays; track d; let i = $index) {
            <label><input type="checkbox" [checked]="dayOn(i)" (change)="toggleDay(i)" [attr.aria-label]="d" /> {{ d }}</label>
          }
        </div>
        <div class="scope">
          <erp-form-field [label]="'settings.promotions.items' | transloco" [hint]="'settings.promotions.itemsHint' | transloco">
            <erp-autocomplete [search]="lookups.searchItems" [display]="itemLabel" [detail]="itemDetail" [selected]="null" (selectedChange)="addItem($any($event))" [ariaLabel]="'settings.promotions.items' | transloco" />
          </erp-form-field>
          <div class="chips">
            @for (it of v().items; track it.id) {
              <span class="chip" data-item>{{ it.name }} <button type="button" (click)="dropItem(it.id)" [attr.aria-label]="'settings.promotions.remove' | transloco: { name: it.name }">×</button></span>
            }
          </div>
          @if (categories().length) {
            <p class="muted">{{ 'settings.promotions.categories' | transloco }}</p>
            <div class="cats" role="group" [attr.aria-label]="'settings.promotions.categories' | transloco">
              @for (c of categories(); track c.id) {
                <label><input type="checkbox" [checked]="v().category_ids.includes(c.id)" (change)="toggleCategory(c.id)" /> {{ c.name }}</label>
              }
            </div>
          }
          @if (groups().length) {
            <p class="muted">{{ 'settings.promotions.groups' | transloco }}</p>
            <div class="cats" role="group" data-groups [attr.aria-label]="'settings.promotions.groups' | transloco">
              @for (g of groups(); track g.id) {
                <label><input type="checkbox" [checked]="v().group_ids.includes(g.id)" (change)="toggleGroup(g.id)" /> {{ g.name }}</label>
              }
            </div>
          }
        </div>
        @if (problem(); as p) {
          <p class="muted">{{ 'settings.promotions.problems.' + p | transloco }}</p>
        }
        <erp-problem-note [problem]="saveError()" />
        <div class="table-actions">
          @if (v().id) {
            <button erp-button type="button" (click)="toggleActive()">{{ (editingActive() ? 'settings.promotions.switchOff' : 'settings.promotions.switchOn') | transloco }}</button>
            <button erp-button type="button" (click)="reset()">{{ 'common.cancel' | transloco }}</button>
          }
          <button erp-button variant="primary" type="button" [disabled]="saving() || !!problem()" (click)="save()">
            {{ (v().id ? 'common.save' : 'settings.promotions.add') | transloco }}
          </button>
        </div>
      </erp-card>
      <erp-card [flush]="true">
        <erp-data-grid
          [columns]="columns()"
          [rows]="list.data() ?? []"
          [loading]="list.loading()"
          [error]="list.error()"
          [emptyTitle]="'settings.promotions.empty' | transloco"
          (retry)="load()"
          (rowClick)="edit($event)"
        />
      </erp-card>
    </div>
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
          if (p.rule.item_ids?.length) parts.push(t('settings.promotions.nItems', { n: p.rule.item_ids.length }));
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

  protected addItem(it: ItemRef | null): void {
    if (it && !this.v().items.some((x) => x.id === it.id)) this.set({ items: [...this.v().items, it] });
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

  protected reset(): void {
    this.v.set(blankPromo());
    this.saveError.set(null);
  }

  protected edit(p: PromotionRow): void {
    this.saveError.set(null);
    const ids = p.rule.item_ids ?? [];
    (ids.length ? forkJoin(ids.map((id) => this.lookups.item(id))) : of([] as ItemRef[])).subscribe({
      next: (items) => this.v.set(promoToDraft(p, items)),
      error: (e: unknown) => this.saveError.set(toProblem(e)),
    });
  }

  protected toggleActive(): void {
    const id = this.v().id;
    if (!id) return;
    this.api.setActive(id, !this.editingActive()).subscribe({
      next: () => {
        this.reset();
        this.load();
      },
      error: (e: unknown) => this.saveError.set(toProblem(e)),
    });
  }

  protected save(): void {
    const d = this.v();
    if (this.saving() || promoProblem(d)) return;
    this.saving.set(true);
    this.saveError.set(null);
    this.api.save(d.id, promoBody(d)).subscribe({
      next: (p) => {
        this.toast.success(this.t()('settings.promotions.saved', { name: p.name }));
        this.saving.set(false);
        this.reset();
        this.load();
      },
      error: (e: unknown) => {
        this.saveError.set(toProblem(e));
        this.saving.set(false);
      },
    });
  }
}
