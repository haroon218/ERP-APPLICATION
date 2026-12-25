import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { AuthStore } from '../../core/auth/auth.store';
import { ToastService } from '../../core/notify/toast.service';
import { LookupApi, PartyRef, partyDetail, partyLabel } from '../../shared/data/lookup.api';
import {
  AutocompleteComponent,
  ButtonComponent,
  CardComponent,
  DecimalInputComponent,
  DialogComponent,
  EmptyStateComponent,
  ErrorStateComponent,
  FormFieldComponent,
  InputComponent,
  ProblemNoteComponent,
  SelectComponent,
  SkeletonComponent,
} from '../../shared/ui';
import { dec, formatMoney } from '../../shared/util/decimal';
import { trimZeros } from '../../shared/util/doc-lines';
import { loadState } from '../../shared/util/load';
import { submitState } from '../../shared/util/submit';
import { ItemDetail, ItemPlanning, ItemVendorBody, ItemsApi, PlanningBody } from './items.api';

export interface PlanningForm {
  safety: string;
  lead: string;
  sizing: string | null;
  minOrder: string;
  multiple: string;
  max: string;
}

const shown = (v: string): string => (dec(v).eq(0) ? '' : trimZeros(v));

export function planningForm(p: ItemPlanning): PlanningForm {
  return { safety: shown(p.safety_stock), lead: p.lead_time_days ? String(p.lead_time_days) : '', sizing: p.lot_sizing || 'lot_for_lot', minOrder: shown(p.min_order_qty), multiple: shown(p.order_multiple), max: shown(p.max_qty) };
}

/** PUT planning body: emptied amounts go as 0; the multiple must stay above zero, so empty means 1. */
export function planningBody(f: PlanningForm): PlanningBody {
  return {
    safety_stock: f.safety || '0',
    lead_time_days: Math.trunc(Number(f.lead || '0')),
    lot_sizing: f.sizing ?? 'lot_for_lot',
    min_order_qty: f.minOrder || '0',
    order_multiple: f.multiple && dec(f.multiple).gt(0) ? f.multiple : '1',
    max_qty: f.max || '0',
  };
}

export function planningProblem(f: PlanningForm): string {
  if (f.sizing === 'order_up_to' && !dec(f.max).gt(0)) return 'To fill up to a level, enter the most to keep in stock.';
  if (Number(f.lead || '0') > 3650) return 'The delivery time is at most 3650 days.';
  return '';
}

/** Item → Buying: who it is bought from and how much to order when it runs low. */
@Component({
  selector: 'erp-item-buying-tab',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AutocompleteComponent,
    ButtonComponent,
    CardComponent,
    DecimalInputComponent,
    DialogComponent,
    EmptyStateComponent,
    ErrorStateComponent,
    FormFieldComponent,
    InputComponent,
    ProblemNoteComponent,
    SelectComponent,
    SkeletonComponent,
  ],
  template: `
    @if (plan.error(); as e) {
      <erp-card><erp-error-state [problem]="e" (retry)="load()" /></erp-card>
    } @else if (!plan.data()) {
      <erp-card><erp-skeleton [lines]="4" height="28px" /></erp-card>
    } @else {
      <erp-card title="Usual vendor" subtitle="Reorder suggestions order from this vendor at the last price">
        @if (canEdit) {<button card-actions erp-button size="sm" type="button" data-add-vendor (click)="openVendor()">Add or change vendor</button>}
        @if (plan.data()!.preferred_vendor_id; as vid) {
          <div class="vendor" data-vendor>
            <dl class="facts">
              <div><dt>Vendor</dt><dd>{{ vendor()?.name || '…' }}</dd></div>
              <div><dt>Last price</dt><dd>{{ plan.data()!.preferred_vendor_last_price ? money(plan.data()!.preferred_vendor_last_price!) : 'Not set' }}</dd></div>
              <div><dt>Delivers in</dt><dd>{{ plan.data()!.preferred_vendor_lead_time_days === null ? 'Not set' : plan.data()!.preferred_vendor_lead_time_days + ' days' }}</dd></div>
            </dl>
            @if (canEdit) {<button erp-button size="sm" variant="danger" type="button" data-remove-vendor [loading]="vendorSubmit.saving()" (click)="removeVendor(vid)">Remove</button>}
          </div>
        } @else {
          <erp-empty-state title="No usual vendor" message="Name the vendor you buy this item from, with their item code, price and delivery time." />
        }
      </erp-card>

      <erp-card title="How much to order" subtitle="Used by reorder suggestions and production planning">
        <erp-problem-note [problem]="submit.problem()" />
        <form class="grid" (submit)="$event.preventDefault(); save()">
          <erp-form-field label="Order" class="wide">
            <erp-select [options]="sizings" [value]="form().sizing" (valueChange)="set('sizing', $event ?? 'lot_for_lot')" [disabled]="!canEdit" ariaLabel="How to size an order" />
          </erp-form-field>
          <erp-form-field label="Most to keep in stock"><erp-decimal-input [value]="form().max" (valueChange)="set('max', $event)" [precision]="3" [suffix]="item().base_uom" [disabled]="!canEdit" ariaLabel="Most to keep in stock" /></erp-form-field>
          <erp-form-field label="Safety stock" hint="Kept back for busy days and late deliveries."><erp-decimal-input [value]="form().safety" (valueChange)="set('safety', $event)" [precision]="3" [suffix]="item().base_uom" [disabled]="!canEdit" ariaLabel="Safety stock" /></erp-form-field>
          <erp-form-field label="Smallest order"><erp-decimal-input [value]="form().minOrder" (valueChange)="set('minOrder', $event)" [precision]="3" [suffix]="item().base_uom" [disabled]="!canEdit" ariaLabel="Smallest order" /></erp-form-field>
          <erp-form-field label="Order in multiples of" hint="For example 12 for a carton of 12."><erp-decimal-input [value]="form().multiple" (valueChange)="set('multiple', $event)" [precision]="3" [suffix]="item().base_uom" [disabled]="!canEdit" ariaLabel="Order in multiples of" /></erp-form-field>
          <erp-form-field label="Delivery time"><erp-decimal-input [value]="form().lead" (valueChange)="set('lead', $event)" [precision]="0" suffix="days" [disabled]="!canEdit" ariaLabel="Delivery time" /></erp-form-field>
        </form>
        @if (problem(); as msg) {<p class="err" role="alert">{{ msg }}</p>}
        @if (canEdit) {<div class="go"><button erp-button variant="primary" type="button" data-save-planning [loading]="submit.saving()" (click)="save()">Save ordering rules</button></div>}
      </erp-card>
    }

    <erp-dialog title="Vendor of this item" [(visible)]="vendorOpen" [side]="true" width="420px">
      <div class="fields">
        <erp-problem-note [problem]="vendorSubmit.problem()" />
        <erp-form-field label="Vendor" [required]="true" [error]="vendorSubmit.errors()['party_id']">
          <erp-autocomplete [search]="lookups.searchVendors" [display]="partyLabel" [detail]="partyDetail" [(selected)]="party" placeholder="Type a vendor" ariaLabel="Vendor" />
        </erp-form-field>
        <erp-form-field label="Their item code"><erp-input [(value)]="code" ariaLabel="Vendor item code" /></erp-form-field>
        <erp-form-field label="Price" [hint]="'For one ' + item().base_uom + '.'"><erp-decimal-input [(value)]="price" [precision]="4" ariaLabel="Vendor price" /></erp-form-field>
        <erp-form-field label="Delivers in"><erp-decimal-input [(value)]="vendorLead" [precision]="0" suffix="days" ariaLabel="Vendor delivery time" /></erp-form-field>
        <label class="chk"><input type="checkbox" [checked]="preferred()" (change)="preferred.set($any($event.target).checked)" /> Buy from this vendor first</label>
      </div>
      <div dialog-footer>
        <button erp-button type="button" (click)="vendorOpen.set(false)">Cancel</button>
        <button erp-button variant="primary" type="button" data-save-vendor [loading]="vendorSubmit.saving()" (click)="saveVendor()">Save vendor</button>
      </div>
    </erp-dialog>
  `,
  styles: `
    :host {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      gap: var(--sp-4);
    }
    .vendor {
      display: flex;
      align-items: center;
      gap: var(--sp-4);
    }
    .vendor .facts {
      flex: 1;
    }
    .grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(min(100%, 220px), 1fr));
      gap: var(--sp-4);
      max-width: 860px;
    }
    .fields {
      display: grid;
      gap: var(--sp-4);
    }
    .chk {
      display: flex;
      gap: var(--sp-2);
      align-items: center;
    }
    .go {
      margin-block-start: var(--sp-4);
    }
    .err {
      margin: var(--sp-3) 0 0;
      color: var(--danger);
      font-size: 13px;
    }
  `,
})
export class ItemBuyingTabComponent {
  private readonly api = inject(ItemsApi);
  private readonly toast = inject(ToastService);
  protected readonly lookups = inject(LookupApi);
  protected readonly canEdit = inject(AuthStore).can('inventory.item.edit');
  protected readonly partyLabel = partyLabel;
  protected readonly partyDetail = partyDetail;
  protected readonly money = formatMoney;

  readonly item = input.required<ItemDetail>();
  /** Planning moves the item's version on: the page reads the item again. */
  readonly changed = output<void>();

  protected readonly sizings = [
    { value: 'lot_for_lot', label: 'Only what is short' },
    { value: 'order_up_to', label: 'Fill up to the most to keep' },
  ];
  protected readonly plan = loadState<ItemPlanning>();
  protected readonly form = signal<PlanningForm>({ safety: '', lead: '', sizing: 'lot_for_lot', minOrder: '', multiple: '', max: '' });
  protected readonly problem = signal('');
  protected readonly submit = submitState();
  protected readonly vendor = signal<PartyRef | null>(null);

  protected readonly vendorOpen = signal(false);
  protected readonly vendorSubmit = submitState();
  protected readonly party = signal<PartyRef | null>(null);
  protected readonly code = signal('');
  protected readonly price = signal('');
  protected readonly vendorLead = signal('');
  protected readonly preferred = signal(true);
  private readonly itemId = computed(() => this.item().id);

  constructor() {
    effect(() => {
      this.itemId();
      untracked(() => this.load());
    });
  }

  protected load(): void {
    this.plan.run(this.api.planning(this.itemId()), (p) => this.accept(p));
  }

  private accept(p: ItemPlanning): void {
    this.form.set(planningForm(p));
    this.vendor.set(null);
    if (p.preferred_vendor_id) this.lookups.party(p.preferred_vendor_id).subscribe({ next: (v) => this.vendor.set(v), error: () => undefined });
  }

  protected set(key: keyof PlanningForm, value: string): void {
    this.form.update((f) => ({ ...f, [key]: value }));
    this.problem.set('');
  }

  protected save(): void {
    this.problem.set(planningProblem(this.form()));
    if (this.problem()) return;
    this.submit.run(
      () => this.api.savePlanning(this.itemId(), planningBody(this.form())),
      (p) => {
        this.plan.set(p);
        this.form.set(planningForm(p));
        this.toast.success('Ordering rules saved');
        this.changed.emit();
      },
    );
  }

  protected openVendor(): void {
    const p = this.plan.data();
    this.party.set(this.vendor());
    this.code.set('');
    this.price.set(p?.preferred_vendor_last_price ? trimZeros(p.preferred_vendor_last_price) : '');
    this.vendorLead.set(p?.preferred_vendor_lead_time_days ? String(p.preferred_vendor_lead_time_days) : '');
    this.preferred.set(true);
    this.vendorSubmit.reset();
    this.vendorOpen.set(true);
  }

  protected saveVendor(): void {
    const party = this.party();
    if (!this.vendorSubmit.check(party ? {} : { party_id: 'Choose the vendor.' })) return;
    const body: ItemVendorBody = {
      party_id: party!.id,
      is_preferred: this.preferred(),
      ...(this.code().trim() ? { vendor_item_code: this.code().trim() } : {}),
      ...(this.price() ? { last_price: this.price() } : {}),
      ...(this.vendorLead() ? { lead_time_days: Number(this.vendorLead()) } : {}),
    };
    this.vendorSubmit.run(
      () => this.api.saveVendor(this.itemId(), body),
      () => {
        this.vendorOpen.set(false);
        this.toast.success('Vendor saved', party!.name);
        this.load();
      },
    );
  }

  protected removeVendor(id: string): void {
    this.vendorSubmit.run(
      () => this.api.removeVendor(this.itemId(), id),
      () => {
        this.toast.success('Vendor removed');
        this.load();
      },
    );
  }
}
