import { ChangeDetectionStrategy, Component, computed, effect, inject, input, model, output, signal, untracked } from '@angular/core';
import { ToastService } from '../../core/notify/toast.service';
import { ItemRef, LookupApi, PartyRef, itemLabel, partyLabel } from '../../shared/data/lookup.api';
import { AutocompleteComponent, ButtonComponent, DialogComponent, FormFieldComponent, InputComponent, ProblemNoteComponent, SelectComponent } from '../../shared/ui';
import { submitState } from '../../shared/util/submit';
import { TaxApi, TaxAssignment, TaxCode, TaxGroup } from './tax.api';

/** Drawer to give an item, a category, a customer or a vendor its own tax group, exemption or withholding. */
@Component({
  selector: 'erp-tax-assign-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AutocompleteComponent, ButtonComponent, DialogComponent, FormFieldComponent, InputComponent, ProblemNoteComponent, SelectComponent],
  template: `
    <erp-dialog [title]="edit() ? 'Tax of ' + edit()!.name : 'Tax of an item, category or party'" [(visible)]="visible" [side]="true" width="440px">
      <div class="form">
        <erp-problem-note [problem]="submit.problem()" />
        @if (!edit()) {
          <erp-form-field label="For"><erp-select [options]="targets" [value]="type()" (valueChange)="setType($event)" ariaLabel="Assign to" /></erp-form-field>
          @switch (type()) {
            @case ('item') {
              <erp-form-field label="Item" [required]="true"><erp-autocomplete [search]="lookups.searchItems" [display]="itemLabel" [(selected)]="item" ariaLabel="Item" /></erp-form-field>
            }
            @case ('category') {
              <erp-form-field label="Category" [required]="true"><erp-select [options]="categories()" [value]="category()" (valueChange)="category.set($event)" ariaLabel="Category" /></erp-form-field>
            }
            @default {
              <erp-form-field [label]="type() === 'vendor' ? 'Vendor' : 'Customer'" [required]="true">
                <erp-autocomplete [search]="type() === 'vendor' ? lookups.searchVendors : lookups.searchCustomers" [display]="partyLabel" [(selected)]="party" ariaLabel="Party" />
              </erp-form-field>
            }
          }
        }
        <erp-form-field label="On sales"><erp-select [options]="groupOptions()" [value]="sales()" (valueChange)="sales.set($event)" [clearable]="true" placeholder="The default group" ariaLabel="Sales group" /></erp-form-field>
        <erp-form-field label="On purchases"><erp-select [options]="groupOptions()" [value]="buy()" (valueChange)="buy.set($event)" [clearable]="true" placeholder="The default group" ariaLabel="Purchase group" /></erp-form-field>
        @if (isParty() && withholding().length) {
          <erp-form-field label="Withhold from payments" hint="Deducted when this vendor is paid."><erp-select [options]="withholding()" [value]="wht()" (valueChange)="wht.set($event)" [clearable]="true" placeholder="Nothing" ariaLabel="Withholding tax" /></erp-form-field>
        }
        <label class="chk"><button type="button" class="sw" role="switch" [attr.aria-checked]="exempt()" aria-label="Exempt" (click)="exempt.set(!exempt())"><i></i></button> Exempt from tax</label>
        @if (exempt()) {
          <erp-form-field label="Certificate or reference" hint="Printed with the invoice."><erp-input [(value)]="ref" ariaLabel="Exemption reference" /></erp-form-field>
        }
      </div>
      <div dialog-footer>
        <button erp-button type="button" (click)="visible.set(false)">Close</button>
        <button erp-button variant="primary" type="button" [disabled]="!target()" [loading]="submit.saving()" (click)="save()">Save</button>
      </div>
    </erp-dialog>
  `,
  styles: `
    .form {
      display: grid;
      gap: var(--sp-3);
    }
    .chk {
      display: flex;
      gap: var(--sp-2);
      align-items: center;
      font-size: 13px;
    }
  `,
})
export class TaxAssignFormComponent {
  private readonly api = inject(TaxApi);
  private readonly toast = inject(ToastService);
  protected readonly lookups = inject(LookupApi);
  protected readonly itemLabel = itemLabel;
  protected readonly partyLabel = partyLabel;

  /** The assignment to change, with the name of what it is for; null adds one. */
  readonly edit = input<{ name: string; a: TaxAssignment } | null>(null);
  readonly codes = input<TaxCode[]>([]);
  readonly groups = input<TaxGroup[]>([]);
  readonly categories = input<{ value: string; label: string }[]>([]);
  readonly visible = model(false);
  readonly saved = output<void>();

  protected readonly targets = [
    { value: 'item', label: 'An item' },
    { value: 'category', label: 'A category of items' },
    { value: 'customer', label: 'A customer' },
    { value: 'vendor', label: 'A vendor' },
  ];
  protected readonly type = signal('item');
  protected readonly item = signal<ItemRef | null>(null);
  protected readonly party = signal<PartyRef | null>(null);
  protected readonly category = signal<string | null>(null);
  protected readonly sales = signal<string | null>(null);
  protected readonly buy = signal<string | null>(null);
  protected readonly wht = signal<string | null>(null);
  protected readonly exempt = signal(false);
  protected readonly ref = signal('');
  protected readonly submit = submitState();
  protected readonly groupOptions = computed(() => this.groups().filter((g) => g.active).map((g) => ({ value: g.id, label: g.name })));
  protected readonly withholding = computed(() => this.codes().filter((c) => c.active && c.kind === 'withholding').map((c) => ({ value: c.id, label: `${c.name} (${c.rate ?? 0}%)` })));
  protected readonly isParty = computed(() => (this.edit() ? this.edit()!.a.target_type === 'party' : this.type() === 'vendor' || this.type() === 'customer'));
  protected readonly target = computed<{ type: string; id: string } | null>(() => {
    const e = this.edit()?.a;
    if (e) return { type: e.target_type, id: e.target_id };
    const t = this.type();
    const id = t === 'item' ? this.item()?.id : t === 'category' ? this.category() : this.party()?.id;
    return id ? { type: t === 'customer' || t === 'vendor' ? 'party' : t, id } : null;
  });

  constructor() {
    effect(() => {
      if (!this.visible()) return;
      const a = this.edit()?.a ?? null;
      untracked(() => {
        this.setType('item');
        this.sales.set(a?.sales_group_id ?? null);
        this.buy.set(a?.purchase_group_id ?? null);
        this.wht.set(a?.withholding_code_id ?? null);
        this.exempt.set(a?.exempt ?? false);
        this.ref.set(a?.exemption_ref ?? '');
        this.submit.reset();
      });
    });
  }

  protected setType(t: string | null): void {
    this.type.set(t ?? 'item');
    this.item.set(null);
    this.party.set(null);
    this.category.set(null);
  }

  protected save(): void {
    const t = this.target()!;
    this.submit.run(
      () =>
        this.api.saveAssignment({
          target_type: t.type,
          target_id: t.id,
          sales_group_id: this.sales(),
          purchase_group_id: this.buy(),
          exempt: this.exempt(),
          exemption_ref: this.exempt() ? this.ref().trim() : '',
          withholding_code_id: this.isParty() ? this.wht() : null,
          ...(this.edit()?.a.version !== undefined ? { version: this.edit()!.a.version } : {}),
        }),
      () => {
        this.toast.success('Tax set');
        this.visible.set(false);
        this.saved.emit();
      },
    );
  }
}
