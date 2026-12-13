import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { LookupApi, itemDetail, itemLabel } from '../../shared/data/lookup.api';
import { AutocompleteComponent, ButtonComponent, CardComponent, DecimalInputComponent, FormFieldComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent } from '../../shared/ui';
import { dec, formatMoney, toFixed } from '../../shared/util/decimal';
import { loadState } from '../../shared/util/load';
import { DealDraft, DealRow, DealsApi, PartDraft, SlotDraft, WEEKDAYS, blankDeal, blankPart, blankSlot, dealProblem, dealToDraft, listValue, windowText } from './deals.api';
import { SETTINGS_FORM_STYLES } from './settings-shared';

/**
 * Settings → Deals (R2, ADR-0039): fixed-price bundles with parts to choose ("any 1 burger, fries, any 1
 * drink"), upgrade charges, and the days and hours a deal is on. The deal is sold at the till like a dish.
 */
@Component({
  selector: 'erp-deals-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AutocompleteComponent, ButtonComponent, CardComponent, DecimalInputComponent, FormFieldComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent],
  styles: [
    SETTINGS_FORM_STYLES,
    `
      .layout { display: grid; grid-template-columns: minmax(240px, 320px) 1fr; gap: var(--sp-4); align-items: start; }
      @media (max-width: 900px) { .layout { grid-template-columns: 1fr; } }
      .deals { display: flex; flex-direction: column; gap: var(--sp-2); }
      .deal { text-align: start; border: 1px solid var(--color-border, #e5e7eb); border-radius: 8px; padding: var(--sp-2) var(--sp-3); background: var(--color-surface, #fff); cursor: pointer; }
      .deal.on { border-color: var(--color-primary, #2563eb); box-shadow: 0 0 0 1px var(--color-primary, #2563eb); }
      .deal.off { opacity: 0.6; }
      .deal small { display: block; color: var(--color-muted, #6b7280); }
      .row { display: grid; grid-template-columns: 2fr 1fr 1fr; gap: var(--sp-3); align-items: end; }
      .row4 { display: grid; grid-template-columns: repeat(4, 1fr); gap: var(--sp-3); align-items: end; }
      .days { display: flex; flex-wrap: wrap; gap: var(--sp-2); margin: var(--sp-2) 0; }
      .days label { display: inline-flex; gap: 4px; align-items: center; border: 1px solid var(--color-border, #e5e7eb); border-radius: 6px; padding: 4px 8px; }
      .slot { border: 1px solid var(--color-border, #e5e7eb); border-radius: 8px; padding: var(--sp-3); margin-bottom: var(--sp-3); }
      .slot-head { display: grid; grid-template-columns: 2fr 1fr auto; gap: var(--sp-3); align-items: end; }
      table { width: 100%; border-collapse: collapse; margin-top: var(--sp-2); }
      th, td { padding: 4px; text-align: start; vertical-align: middle; }
      th { font-size: 12px; color: var(--color-muted, #6b7280); font-weight: 600; }
      .worth { margin: var(--sp-2) 0; font-weight: 600; }
      .save { color: var(--color-success, #15803d); }
      .actions { display: flex; gap: var(--sp-2); justify-content: flex-end; margin-top: var(--sp-3); }
      .hint { color: var(--color-muted, #6b7280); font-size: 13px; margin: 0 0 var(--sp-2); }
      .warn { color: var(--color-danger, #b91c1c); }
      .erp-native { width: 100%; height: 38px; padding: 0 var(--sp-2); border: 1px solid var(--color-border, #d1d5db); border-radius: 6px; font: inherit; background: var(--color-surface, #fff); color: inherit; }
    `,
  ],
  template: `
    <erp-page-header title="Deals" subtitle="Fixed-price bundles: pick the parts, upgrades and the hours they are on" />
    <div class="layout">
      <erp-card title="Deals">
        <div class="deals">
          <button erp-button variant="primary" type="button" (click)="startNew()">New deal</button>
          <erp-problem-note [problem]="list.error()" />
          @for (d of list.data() ?? []; track d.item_id) {
            <button type="button" class="deal" [class.on]="d.item_id === v().item_id" [class.off]="!d.window.is_active" (click)="edit(d)" [attr.aria-label]="'Deal ' + d.name">
              <strong>{{ d.name }} · {{ money(d.price) }}</strong>
              <small>{{ partsText(d) }}</small>
              <small>{{ when(d.window) }}{{ d.window.is_active ? '' : ' · off' }}</small>
            </button>
          } @empty {
            @if (!list.loading()) {
              <p class="hint">No deals yet. Example: Lunch Deal = any burger + fries + any drink for 899, Mon–Fri 12:00–16:00.</p>
            }
          }
        </div>
      </erp-card>

      <erp-card [title]="v().item_id ? 'Change ' + v().name : 'New deal'">
        <div class="row">
          <erp-form-field label="Deal name" [required]="true">
            <erp-input [value]="v().name" (valueChange)="set({ name: $event })" ariaLabel="Deal name" />
          </erp-form-field>
          <erp-form-field label="Deal price" [required]="true">
            <erp-decimal-input [precision]="2" [value]="v().price" (valueChange)="set({ price: $event })" ariaLabel="Deal price" />
          </erp-form-field>
          <erp-form-field label="Code" hint="Blank = next number">
            <erp-input [value]="v().code" (valueChange)="set({ code: $event })" [disabled]="!!v().item_id" ariaLabel="Deal code" />
          </erp-form-field>
        </div>

        <h3>Parts</h3>
        <p class="hint">Each part is a choice: "Main: pick 1 of Burger, Zinger". A part with one item is filled in at the till. An upgrade is added to the deal price (Zinger +100).</p>
        @for (s of v().slots; track $index; let si = $index) {
          <div class="slot">
            <div class="slot-head">
              <erp-form-field label="Part name">
                <erp-input [value]="s.name" (valueChange)="setSlot(si, { name: $event })" [ariaLabel]="'Part name ' + (si + 1)" />
              </erp-form-field>
              <erp-form-field label="How many to pick">
                <erp-decimal-input [precision]="0" [value]="s.pick" (valueChange)="setSlot(si, { pick: $event })" [ariaLabel]="'Pick ' + (si + 1)" />
              </erp-form-field>
              <button erp-button type="button" (click)="removeSlot(si)" [attr.aria-label]="'Remove part ' + (si + 1)">Remove part</button>
            </div>
            <table>
              <thead><tr><th>Item to choose</th><th style="width: 110px">Qty</th><th style="width: 130px">Upgrade +</th><th></th></tr></thead>
              <tbody>
                @for (p of s.parts; track $index; let pi = $index) {
                  <tr>
                    <td>
                      <erp-autocomplete [search]="lookups.searchItems" [display]="itemLabel" [detail]="itemDetail" [selected]="p.item" (selectedChange)="setPart(si, pi, { item: $any($event) })" [compact]="true" placeholder="Type an item" [ariaLabel]="'Part ' + (si + 1) + ' item ' + (pi + 1)" />
                    </td>
                    <td><erp-decimal-input [precision]="3" [value]="p.qty" (valueChange)="setPart(si, pi, { qty: $event })" [ariaLabel]="'Part ' + (si + 1) + ' qty ' + (pi + 1)" /></td>
                    <td><erp-decimal-input [precision]="2" [value]="p.upgrade" (valueChange)="setPart(si, pi, { upgrade: $event || '0' })" [ariaLabel]="'Part ' + (si + 1) + ' upgrade ' + (pi + 1)" /></td>
                    <td><button erp-button type="button" (click)="removePart(si, pi)" [attr.aria-label]="'Remove item ' + (pi + 1) + ' of part ' + (si + 1)">×</button></td>
                  </tr>
                }
              </tbody>
            </table>
            <button erp-button type="button" (click)="addPart(si)">Add item</button>
          </div>
        }
        <button erp-button type="button" (click)="addSlot()">Add part</button>
        <p class="worth">
          Bought one by one: {{ money(worth()) }}
          @if (saving() !== null) {
            · <span class="save">customer saves {{ money(saving()!) }}</span>
          }
        </p>

        <h3>When it is on</h3>
        <div class="days" role="group" aria-label="Days">
          @for (day of weekdays; track day; let i = $index) {
            <label><input type="checkbox" [checked]="dayOn(i)" (change)="toggleDay(i)" [attr.aria-label]="day" /> {{ day }}</label>
          }
        </div>
        <div class="row4">
          <erp-form-field label="From time" hint="HH:MM, blank = all day">
            <input class="erp-native" type="time" [value]="v().from_time" (input)="set({ from_time: $any($event.target).value })" aria-label="From time" />
          </erp-form-field>
          <erp-form-field label="To time" hint="Past midnight is fine">
            <input class="erp-native" type="time" [value]="v().to_time" (input)="set({ to_time: $any($event.target).value })" aria-label="To time" />
          </erp-form-field>
          <erp-form-field label="First day" hint="Blank = from now">
            <input class="erp-native" type="date" [value]="v().valid_from" (input)="set({ valid_from: $any($event.target).value })" aria-label="First day" />
          </erp-form-field>
          <erp-form-field label="Last day" hint="Blank = no end">
            <input class="erp-native" type="date" [value]="v().valid_to" (input)="set({ valid_to: $any($event.target).value })" aria-label="Last day" />
          </erp-form-field>
        </div>
        <label class="check">
          <input type="checkbox" [checked]="v().is_active" (change)="set({ is_active: $any($event.target).checked })" />
          On sale
        </label>

        @if (problem(); as p) {
          <p class="warn" role="alert">{{ p }}</p>
        }
        <erp-problem-note [problem]="saveError()" />
        <div class="actions">
          @if (v().item_id) {
            <button erp-button type="button" (click)="startNew()">Cancel</button>
          }
          <button erp-button variant="primary" type="button" [disabled]="busy()" (click)="save()">{{ v().item_id ? 'Save' : 'Create deal' }}</button>
        </div>
      </erp-card>
    </div>
  `,
})
export class DealsPage {
  private readonly api = inject(DealsApi);
  private readonly ctx = inject(ContextStore);
  private readonly toast = inject(ToastService);
  protected readonly lookups = inject(LookupApi);
  protected readonly itemLabel = itemLabel;
  protected readonly itemDetail = itemDetail;
  protected readonly money = formatMoney;
  protected readonly weekdays = WEEKDAYS;
  protected readonly when = windowText;

  protected readonly list = loadState<DealRow[]>();
  protected readonly v = signal<DealDraft>(blankDeal());
  protected readonly problem = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly saveError = signal<ProblemDetails | null>(null);
  protected readonly worth = computed(() => listValue(this.v()));
  protected readonly saving = computed(() => {
    const price = this.v().price;
    if (price === '' || !dec(this.worth()).gt(0)) return null;
    const off = dec(this.worth()).minus(dec(price));
    return off.gt(0) ? toFixed(off, 2) : null;
  });

  constructor() {
    effect(() => {
      if (this.ctx.companyId()) untracked(() => this.load());
    });
  }

  protected load(): void {
    this.list.run(this.api.list());
  }

  protected partsText(d: DealRow): string {
    return d.slots.map((s) => `${s.pick} ${s.name}`).join(' + ');
  }

  protected startNew(): void {
    this.v.set(blankDeal());
    this.problem.set(null);
    this.saveError.set(null);
  }

  protected edit(d: DealRow): void {
    this.v.set(dealToDraft(d));
    this.problem.set(null);
    this.saveError.set(null);
  }

  protected set(patch: Partial<DealDraft>): void {
    this.v.update((v) => ({ ...v, ...patch }));
    this.problem.set(null);
  }

  protected dayOn(i: number): boolean {
    return (this.v().days & (1 << i)) !== 0;
  }

  protected toggleDay(i: number): void {
    this.set({ days: this.v().days ^ (1 << i) });
  }

  protected setSlot(si: number, patch: Partial<SlotDraft>): void {
    this.v.update((v) => ({ ...v, slots: v.slots.map((s, j) => (j === si ? { ...s, ...patch } : s)) }));
    this.problem.set(null);
  }

  protected setPart(si: number, pi: number, patch: Partial<PartDraft>): void {
    const s = this.v().slots[si];
    this.setSlot(si, { parts: s.parts.map((p, j) => (j === pi ? { ...p, ...patch } : p)) });
  }

  protected addSlot(): void {
    this.v.update((v) => ({ ...v, slots: [...v.slots, blankSlot()] }));
  }

  protected removeSlot(si: number): void {
    this.v.update((v) => ({ ...v, slots: v.slots.filter((_, j) => j !== si) }));
  }

  protected addPart(si: number): void {
    this.setSlot(si, { parts: [...this.v().slots[si].parts, blankPart()] });
  }

  protected removePart(si: number, pi: number): void {
    this.setSlot(si, { parts: this.v().slots[si].parts.filter((_, j) => j !== pi) });
  }

  protected save(): void {
    const d = this.v();
    const bad = dealProblem(d);
    this.problem.set(bad);
    if (bad || this.busy()) return;
    this.busy.set(true);
    this.saveError.set(null);
    this.api.save(d).subscribe({
      next: (row) => {
        this.toast.success(`${row.name} saved`);
        this.busy.set(false);
        this.v.set(dealToDraft(row));
        this.load();
      },
      error: (e: unknown) => {
        this.saveError.set(toProblem(e));
        this.busy.set(false);
      },
    });
  }
}

