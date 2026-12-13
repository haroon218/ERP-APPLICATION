import { ChangeDetectionStrategy, Component, effect, inject, signal, untracked } from '@angular/core';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { ItemRef, LookupApi, itemDetail, itemLabel } from '../../shared/data/lookup.api';
import { AutocompleteComponent, ButtonComponent, CardComponent, DecimalInputComponent, FormFieldComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent } from '../../shared/ui';
import { formatMoney } from '../../shared/util/decimal';
import { loadState } from '../../shared/util/load';
import { ChoiceGroup, GroupDraft, MenuChoicesApi, OptionDraft, blankGroup, blankOption, draftProblem, ruleText, toDraft } from './menu-choices.api';
import { SETTINGS_FORM_STYLES } from './settings-shared';

/**
 * Settings → Menu Choices (R1, ADR-0038): the sizes, toppings and add-ons the till asks for when a
 * dish is rung up. A choice can add to the price, take a stock item off the shelf (extra cheese),
 * or be a plain instruction for the kitchen (no onion).
 */
@Component({
  selector: 'erp-menu-choices-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AutocompleteComponent, ButtonComponent, CardComponent, DecimalInputComponent, FormFieldComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent],
  styles: [
    SETTINGS_FORM_STYLES,
    `
      .layout { display: grid; grid-template-columns: minmax(240px, 320px) 1fr; gap: var(--sp-4); align-items: start; }
      @media (max-width: 900px) { .layout { grid-template-columns: 1fr; } }
      .groups { display: flex; flex-direction: column; gap: var(--sp-2); }
      .group { text-align: start; border: 1px solid var(--color-border, #e5e7eb); border-radius: 8px; padding: var(--sp-2) var(--sp-3); background: var(--color-surface, #fff); cursor: pointer; }
      .group.on { border-color: var(--color-primary, #2563eb); box-shadow: 0 0 0 1px var(--color-primary, #2563eb); }
      .group.off { opacity: 0.6; }
      .group small { display: block; color: var(--color-muted, #6b7280); }
      .head { display: grid; grid-template-columns: 2fr 1fr 1fr auto; gap: var(--sp-3); align-items: end; }
      table { width: 100%; border-collapse: collapse; }
      th, td { padding: 6px 4px; text-align: start; vertical-align: middle; }
      th { font-size: 12px; color: var(--color-muted, #6b7280); font-weight: 600; }
      .chips { display: flex; flex-wrap: wrap; gap: var(--sp-2); margin-bottom: var(--sp-2); }
      .chip { display: inline-flex; gap: 6px; align-items: center; padding: 2px 10px; border-radius: 999px; background: var(--color-surface-2, #f3f4f6); }
      .chip button { border: 0; background: none; cursor: pointer; font-size: 16px; line-height: 1; }
      .actions { display: flex; gap: var(--sp-2); justify-content: flex-end; margin-top: var(--sp-3); }
      .hint { color: var(--color-muted, #6b7280); font-size: 13px; margin: 0 0 var(--sp-2); }
      .warn { color: var(--color-danger, #b91c1c); }
    `,
  ],
  template: `
    <erp-page-header title="Menu Choices" subtitle="Sizes, toppings and add-ons the till asks for when a dish is sold" />
    <div class="layout">
      <erp-card title="Groups">
        <div class="groups">
          <button erp-button variant="primary" type="button" (click)="startNew()">New group</button>
          @if (list.loading()) {
            <p class="hint">Loading…</p>
          }
          <erp-problem-note [problem]="list.error()" />
          @for (g of list.data() ?? []; track g.id) {
            <button type="button" class="group" [class.on]="g.id === v().id" [class.off]="!g.is_active" (click)="edit(g)" [attr.aria-label]="'Group ' + g.name">
              <strong>{{ g.name }}</strong>
              <small>{{ rule(g.min_choices, g.max_choices) }} · {{ activeCount(g) }} choices · {{ g.item_ids.length }} items{{ g.is_active ? '' : ' · off' }}</small>
            </button>
          } @empty {
            @if (!list.loading()) {
              <p class="hint">No groups yet. Start with Size (pick 1) or Toppings (pick up to 3).</p>
            }
          }
        </div>
      </erp-card>

      <erp-card [title]="v().id ? 'Change ' + v().name : 'New group'">
        <div class="head">
          <erp-form-field label="Group name" [required]="true">
            <erp-input [value]="v().name" (valueChange)="set({ name: $event })" ariaLabel="Group name" />
          </erp-form-field>
          <erp-form-field label="Pick at least" hint="0 = optional">
            <erp-decimal-input [precision]="0" [value]="v().min" (valueChange)="set({ min: $event || '0' })" ariaLabel="Pick at least" />
          </erp-form-field>
          <erp-form-field label="Pick at most" hint="0 = any number">
            <erp-decimal-input [precision]="0" [value]="v().max" (valueChange)="set({ max: $event || '0' })" ariaLabel="Pick at most" />
          </erp-form-field>
          <label class="check">
            <input type="checkbox" [checked]="v().is_active" (change)="set({ is_active: $any($event.target).checked })" />
            In use
          </label>
        </div>

        <h3>Choices</h3>
        <p class="hint">Price is added to the dish. Pick a stock item when the choice uses stock (extra cheese) — it is sold as its own line and taken off the shelf.</p>
        <table>
          <thead>
            <tr><th>Choice</th><th style="width: 120px">Adds to price</th><th>Uses stock item</th><th style="width: 90px">Qty</th><th></th></tr>
          </thead>
          <tbody>
            @for (o of v().options; track $index; let i = $index) {
              <tr>
                <td><erp-input [value]="o.name" (valueChange)="setOpt(i, { name: $event })" [ariaLabel]="'Choice ' + (i + 1)" /></td>
                <td><erp-decimal-input [precision]="2" [value]="o.price" (valueChange)="setOpt(i, { price: $event || '0' })" [ariaLabel]="'Price ' + (i + 1)" /></td>
                <td>
                  <erp-autocomplete [search]="lookups.searchItems" [display]="itemLabel" [detail]="itemDetail" [selected]="o.item" (selectedChange)="setOpt(i, { item: $any($event) })" [compact]="true" placeholder="None" [ariaLabel]="'Stock item ' + (i + 1)" />
                </td>
                <td>
                  @if (o.item) {
                    <erp-decimal-input [precision]="3" [value]="o.qty" (valueChange)="setOpt(i, { qty: $event })" [ariaLabel]="'Qty ' + (i + 1)" />
                  }
                </td>
                <td><button erp-button type="button" (click)="removeOpt(i)" [attr.aria-label]="'Remove choice ' + (i + 1)">×</button></td>
              </tr>
            }
          </tbody>
        </table>
        <button erp-button type="button" (click)="addOpt()">Add choice</button>

        <h3>Asked on these items</h3>
        <div class="chips">
          @for (it of v().items; track it.id) {
            <span class="chip">{{ it.name }} <button type="button" (click)="removeItem(it.id)" [attr.aria-label]="'Remove ' + it.name">×</button></span>
          } @empty {
            <span class="hint">No items yet: the till asks this group only on the items listed here.</span>
          }
        </div>
        <erp-form-field label="Add an item">
          <erp-autocomplete [search]="lookups.searchItems" [display]="itemLabel" [detail]="itemDetail" [selected]="picker()" (selectedChange)="addItem($any($event))" placeholder="Type a dish" ariaLabel="Add item" />
        </erp-form-field>

        @if (problem(); as p) {
          <p class="warn" role="alert">{{ p }}</p>
        }
        <erp-problem-note [problem]="saveError()" />
        <div class="actions">
          @if (v().id) {
            <button erp-button type="button" (click)="startNew()">Cancel</button>
          }
          <button erp-button variant="primary" type="button" [disabled]="saving()" (click)="save()">{{ v().id ? 'Save' : 'Create group' }}</button>
        </div>
      </erp-card>
    </div>
  `,
})
export class MenuChoicesPage {
  private readonly api = inject(MenuChoicesApi);
  private readonly ctx = inject(ContextStore);
  private readonly toast = inject(ToastService);
  protected readonly lookups = inject(LookupApi);
  protected readonly itemLabel = itemLabel;
  protected readonly itemDetail = itemDetail;
  protected readonly money = formatMoney;

  protected readonly list = loadState<ChoiceGroup[]>();
  protected readonly v = signal<GroupDraft>(blankGroup());
  protected readonly picker = signal<ItemRef | null>(null);
  protected readonly problem = signal<string | null>(null);
  protected readonly saving = signal(false);
  protected readonly saveError = signal<ProblemDetails | null>(null);

  constructor() {
    effect(() => {
      if (this.ctx.companyId()) untracked(() => this.load());
    });
  }

  protected load(): void {
    this.list.run(this.api.list());
  }

  protected rule(min: number, max: number): string {
    return ruleText(min, max);
  }

  protected activeCount(g: ChoiceGroup): number {
    return g.options.filter((o) => o.is_active).length;
  }

  protected startNew(): void {
    this.v.set(blankGroup());
    this.problem.set(null);
    this.saveError.set(null);
  }

  protected edit(g: ChoiceGroup): void {
    this.v.set(toDraft(g));
    this.problem.set(null);
    this.saveError.set(null);
  }

  protected set(patch: Partial<GroupDraft>): void {
    this.v.update((v) => ({ ...v, ...patch }));
    this.problem.set(null);
  }

  protected setOpt(i: number, patch: Partial<OptionDraft>): void {
    this.v.update((v) => ({ ...v, options: v.options.map((o, j) => (j === i ? { ...o, ...patch } : o)) }));
    this.problem.set(null);
  }

  protected addOpt(): void {
    this.v.update((v) => ({ ...v, options: [...v.options, blankOption()] }));
  }

  protected removeOpt(i: number): void {
    this.v.update((v) => ({ ...v, options: v.options.filter((_, j) => j !== i) }));
  }

  protected addItem(it: ItemRef | null): void {
    this.picker.set(null);
    if (!it || this.v().items.some((x) => x.id === it.id)) return;
    this.v.update((v) => ({ ...v, items: [...v.items, { id: it.id, name: it.name }] }));
    // Clear the box after Angular has applied the pick.
    queueMicrotask(() => this.picker.set(null));
  }

  protected removeItem(id: string): void {
    this.v.update((v) => ({ ...v, items: v.items.filter((x) => x.id !== id) }));
  }

  protected save(): void {
    const d = this.v();
    const bad = draftProblem(d);
    this.problem.set(bad);
    if (bad || this.saving()) return;
    this.saving.set(true);
    this.saveError.set(null);
    this.api.save(d).subscribe({
      next: (g) => {
        this.toast.success(`${g.name} saved`);
        this.saving.set(false);
        this.load();
        this.api.list().subscribe((all) => {
          const fresh = all.find((x) => x.id === g.id);
          if (fresh) this.v.set(toDraft(fresh));
        });
      },
      error: (e: unknown) => {
        this.saveError.set(toProblem(e));
        this.saving.set(false);
      },
    });
  }
}
