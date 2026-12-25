import { ChangeDetectionStrategy, Component, computed, effect, inject, input, model, output, signal, untracked } from '@angular/core';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ToastService } from '../../core/notify/toast.service';
import { LookupApi, PartyRef, partyDetail, partyLabel } from '../../shared/data/lookup.api';
import { AutocompleteComponent, ButtonComponent, DecimalInputComponent, DialogComponent, FormFieldComponent, InputComponent, ProblemNoteComponent, SelectComponent } from '../../shared/ui';
import { today } from '../../shared/util/load';
import { submitState } from '../../shared/util/submit';
import { ProjectsApi } from '../projects/projects.api';
import { AccountsApi, MoneyAccount } from './accounts.api';
import { ACQUISITIONS, Acquisition, Asset, AssetCategory, AssetForm, AssetMethod, AssetsApi, METHODS, assetBody, assetProblem, descriptiveBody, lifeText } from './assets.api';
import { paidFromOptions } from './expense-form.page';

type Option = { value: string; label: string };

/**
 * Drawer to add an asset, or to change one. A draft can change in everything; once it is posted its money
 * and dates stay, and only the name, place, custodian and notes can change.
 */
@Component({
  selector: 'erp-asset-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AutocompleteComponent, ButtonComponent, DecimalInputComponent, DialogComponent, FormFieldComponent, InputComponent, ProblemNoteComponent, SelectComponent],
  template: `
    <erp-dialog [title]="asset() ? 'Change ' + asset()!.code : 'Add asset'" [(visible)]="visible" [side]="true" width="560px">
      <div class="form">
        <erp-problem-note [problem]="submit.problem()" />
        <erp-form-field label="Name" [required]="true"><erp-input [(value)]="name" placeholder="e.g. Toyota Hilux, LEB-1234" ariaLabel="Asset name" /></erp-form-field>
        @if (money()) {
          <erp-form-field label="Category" [required]="true" hint="Sets how it loses value and where it is posted.">
            <erp-select [options]="categoryOptions()" [value]="category()" (valueChange)="setCategory($event)" ariaLabel="Category" />
          </erp-form-field>
          <h3>Cost</h3>
          <div class="pair">
            <erp-form-field label="Bought on" [required]="true"><erp-input type="date" [(value)]="purchased" ariaLabel="Purchase date" /></erp-form-field>
            <erp-form-field label="In use from" hint="Empty: the same day."><erp-input type="date" [(value)]="inService" ariaLabel="In use from" /></erp-form-field>
            <erp-form-field label="Cost" [required]="true"><erp-decimal-input [(value)]="cost" [precision]="2" ariaLabel="Cost" /></erp-form-field>
            <erp-form-field label="Value at the end" hint="What it should still fetch when worn out."><erp-decimal-input [(value)]="salvage" [precision]="2" ariaLabel="Value at the end" /></erp-form-field>
          </div>
          <h3>How you got it</h3>
          <erp-form-field label="Paid or owed" [required]="true"><erp-select [options]="acquisitions" [value]="acquisition()" (valueChange)="setAcquisition($event)" ariaLabel="How you got it" /></erp-form-field>
          @switch (acquisition()) {
            @case ('paid') {
              <erp-form-field label="Paid from" [required]="true"><erp-select [options]="paidOptions()" [value]="paidFrom()" (valueChange)="paidFrom.set($event)" ariaLabel="Paid from" /></erp-form-field>
            }
            @case ('credit') {
              <div class="pair">
                <erp-form-field label="Vendor" [required]="true"><erp-autocomplete [search]="lookups.searchVendors" [display]="partyLabel" [detail]="partyDetail" [(selected)]="vendor" placeholder="Name or code" ariaLabel="Vendor" /></erp-form-field>
                <erp-form-field label="Pay by" hint="Empty: the day it was bought."><erp-input type="date" [(value)]="due" ariaLabel="Pay by" /></erp-form-field>
              </div>
            }
            @default {
              <div class="pair">
                <erp-form-field label="Opening balances as at" [required]="true" hint="The day you start in this system."><erp-input type="date" [(value)]="openingDate" ariaLabel="Opening date" /></erp-form-field>
                <erp-form-field label="Depreciation before that day"><erp-decimal-input [(value)]="openingAccumulated" [precision]="2" ariaLabel="Depreciation before" /></erp-form-field>
              </div>
            }
          }
          <h3>Depreciation</h3>
          <erp-form-field label="Method" [required]="true"><erp-select [options]="methods" [value]="method()" (valueChange)="method.set($event)" ariaLabel="Depreciation method" /></erp-form-field>
          @if (method() === 'straight_line') {
            <erp-form-field label="Useful life in months" [required]="true" [hint]="life() ? 'That is ' + lifeText(+life()) + '.' : 'e.g. 60 for five years'"><erp-decimal-input [(value)]="life" [precision]="0" ariaLabel="Useful life in months" /></erp-form-field>
          } @else if (method() === 'reducing_balance') {
            <erp-form-field label="Rate a year" [required]="true"><erp-decimal-input [(value)]="rate" [precision]="4" suffix="%" ariaLabel="Yearly rate" /></erp-form-field>
          }
        } @else {
          <div class="note note-info">This asset is in the books, so its cost, dates and depreciation stay as they are.</div>
        }
        <h3>Where it is</h3>
        <div class="pair">
          <erp-form-field label="Tag"><erp-input [(value)]="tag" placeholder="Label on the asset" ariaLabel="Tag" /></erp-form-field>
          <erp-form-field label="Serial number"><erp-input [(value)]="serial" ariaLabel="Serial number" /></erp-form-field>
          @if (branches().length) {
            <erp-form-field label="Branch"><erp-select [options]="branches()" [value]="branch()" (valueChange)="branch.set($event)" [clearable]="true" placeholder="Any" ariaLabel="Branch" /></erp-form-field>
          }
          @if (warehouses().length) {
            <erp-form-field label="Warehouse or site"><erp-select [options]="warehouses()" [value]="warehouse()" (valueChange)="warehouse.set($event)" [clearable]="true" placeholder="None" ariaLabel="Warehouse" /></erp-form-field>
          }
          <erp-form-field label="Used by"><erp-input [(value)]="custodian" placeholder="Person or team" ariaLabel="Used by" /></erp-form-field>
          @if (projects().length) {
            <erp-form-field label="Project"><erp-select [options]="projects()" [value]="project()" (valueChange)="project.set($event)" [clearable]="true" placeholder="None" ariaLabel="Project" /></erp-form-field>
          }
        </div>
        <erp-form-field label="Note"><erp-input [(value)]="notes" ariaLabel="Asset note" /></erp-form-field>
        @if (problem(); as msg) {
          <div class="note note-danger" role="alert">{{ msg }}</div>
        }
      </div>
      <div dialog-footer>
        <button erp-button type="button" (click)="visible.set(false)">Close</button>
        @if (asset()) {
          <button erp-button variant="primary" type="button" [loading]="submit.saving()" (click)="save(false)">Save changes</button>
        } @else {
          <button erp-button [variant]="canPost ? 'secondary' : 'primary'" type="button" [loading]="submit.saving()" (click)="save(true)">Save as draft</button>
          @if (canPost) {
            <button erp-button variant="primary" type="button" [loading]="submit.saving()" (click)="save(false)">Add asset</button>
          }
        }
      </div>
    </erp-dialog>
  `,
  styles: `
    .form {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      gap: var(--sp-3);
    }
    .pair {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: var(--sp-3);
      align-items: start;
    }
    h3 {
      margin: var(--sp-2) 0 0;
      font-size: 13px;
      font-weight: 600;
    }
    @media (max-width: 480px) {
      .pair {
        grid-template-columns: minmax(0, 1fr);
      }
    }
  `,
})
export class AssetFormComponent {
  private readonly api = inject(AssetsApi);
  private readonly accounts = inject(AccountsApi);
  private readonly projectsApi = inject(ProjectsApi);
  private readonly auth = inject(AuthStore);
  private readonly ctx = inject(ContextStore);
  private readonly toast = inject(ToastService);
  protected readonly lookups = inject(LookupApi);
  readonly asset = input<Asset | null>(null);
  readonly visible = model(false);
  readonly saved = output<Asset>();

  protected readonly canPost = this.auth.can('acct.fixed_asset.post');
  protected readonly partyLabel = partyLabel;
  protected readonly partyDetail = partyDetail;
  protected readonly lifeText = lifeText;
  protected readonly methods = METHODS;
  protected readonly acquisitions = ACQUISITIONS;
  protected readonly submit = submitState();
  protected readonly problem = signal<string | null>(null);

  private readonly categories = signal<AssetCategory[]>([]);
  private readonly moneyAccounts = signal<MoneyAccount[]>([]);
  protected readonly warehouses = signal<Option[]>([]);
  protected readonly projects = signal<Option[]>([]);
  protected readonly branches = computed<Option[]>(() => this.ctx.branches().map((b) => ({ value: b.id, label: b.name })));
  protected readonly categoryOptions = computed<Option[]>(() => this.categories().filter((c) => c.is_active || c.id === this.category()).map((c) => ({ value: c.id, label: c.name })));
  protected readonly paidOptions = computed(() => paidFromOptions(this.moneyAccounts()));
  /** The money side can still change: a new asset or a draft. */
  protected readonly money = computed(() => !this.asset() || this.asset()!.status === 'draft');

  protected readonly name = signal('');
  protected readonly category = signal<string | null>(null);
  protected readonly serial = signal('');
  protected readonly tag = signal('');
  protected readonly branch = signal<string | null>(null);
  protected readonly warehouse = signal<string | null>(null);
  protected readonly custodian = signal('');
  protected readonly project = signal<string | null>(null);
  protected readonly notes = signal('');
  protected readonly purchased = signal('');
  protected readonly inService = signal('');
  protected readonly cost = signal('');
  protected readonly salvage = signal('');
  protected readonly method = signal<AssetMethod | null>(null);
  protected readonly life = signal('');
  protected readonly rate = signal('');
  protected readonly acquisition = signal<Acquisition>('paid');
  protected readonly paidFrom = signal<string | null>(null);
  protected readonly vendor = signal<PartyRef | null>(null);
  protected readonly due = signal('');
  protected readonly openingDate = signal('');
  protected readonly openingAccumulated = signal('');

  constructor() {
    effect(() => {
      if (this.visible()) untracked(() => this.fill(this.asset()));
    });
  }

  private fill(a: Asset | null): void {
    this.problem.set(null);
    this.submit.reset();
    this.name.set(a?.name ?? '');
    this.category.set(a?.category_id ?? null);
    this.serial.set(a?.serial_no ?? '');
    this.tag.set(a?.tag ?? '');
    this.branch.set(a ? a.branch_id : this.ctx.branchId());
    this.warehouse.set(a?.warehouse_id ?? null);
    this.custodian.set(a?.custodian ?? '');
    this.project.set(a?.project_id ?? null);
    this.notes.set(a?.notes ?? '');
    this.purchased.set(a?.purchase_date ?? today());
    this.inService.set(a && a.in_service_date !== a.purchase_date ? a.in_service_date : '');
    this.cost.set(a?.cost ?? '');
    this.salvage.set(a && +a.salvage ? a.salvage : '');
    this.method.set(a?.method ?? null);
    this.life.set(a?.life_months ? String(a.life_months) : '');
    this.rate.set(a && +a.yearly_rate ? a.yearly_rate : '');
    this.acquisition.set(a?.acquisition ?? 'paid');
    this.paidFrom.set(a?.paid_from_account_id ?? null);
    this.vendor.set(a?.vendor_id ? ({ id: a.vendor_id, code: '', name: a.vendor_name } as PartyRef) : null);
    this.due.set(a?.due_date ?? '');
    this.openingDate.set(a?.opening_date ?? '');
    this.openingAccumulated.set(a && +a.opening_accumulated ? a.opening_accumulated : '');

    this.lookups.warehouses().subscribe({ next: (w) => this.warehouses.set(w.map((x) => ({ value: x.id, label: x.name }))), error: () => undefined });
    if (this.auth.can('projects.project.view')) {
      this.projectsApi.list().subscribe({
        next: (p) => this.projects.set(p.filter((x) => x.status === 'open' || x.id === this.project()).map((x) => ({ value: x.id, label: `${x.code} ${x.name}` }))),
        error: () => undefined,
      });
    }
    if (!this.money()) return;
    this.api.categories().subscribe({ next: (c) => this.categories.set(c), error: () => this.problem.set('The categories could not be loaded. Close this and open it again.') });
    this.accounts.moneyAccounts().subscribe({
      next: (m) => {
        this.moneyAccounts.set(m);
        if (!this.paidFrom()) this.paidFrom.set(this.paidOptions()[0]?.value ?? null);
      },
      error: () => undefined,
    });
  }

  /** A category brings its method, life and rate; they can still be changed for this one asset. */
  protected setCategory(id: string | null): void {
    this.category.set(id);
    const c = this.categories().find((x) => x.id === id);
    if (!c) return;
    this.method.set(c.method);
    this.life.set(c.life_months ? String(c.life_months) : '');
    this.rate.set(+c.yearly_rate ? c.yearly_rate : '');
  }

  protected setAcquisition(a: Acquisition | null): void {
    this.acquisition.set(a ?? 'paid');
    if (a === 'opening' && !this.openingDate()) this.openingDate.set(today());
  }

  private form(): AssetForm {
    return {
      name: this.name(), category: this.category(), serial: this.serial(), tag: this.tag(), branch: this.branch(), warehouse: this.warehouse(),
      custodian: this.custodian(), project: this.project(), notes: this.notes(), purchased: this.purchased(), inService: this.inService(), cost: this.cost(),
      salvage: this.salvage(), method: this.method(), life: this.life(), rate: this.rate(), acquisition: this.acquisition(), paidFrom: this.paidFrom(),
      vendor: this.vendor()?.id ?? null, due: this.due(), openingDate: this.openingDate(), openingAccumulated: this.openingAccumulated(),
    };
  }

  protected save(draft: boolean): void {
    const f = this.form();
    const a = this.asset();
    const msg = this.money() ? assetProblem(f) : f.name.trim() ? null : 'Give the asset a name.';
    this.problem.set(msg);
    if (msg) return;
    const body = this.money() ? assetBody(f) : descriptiveBody(f);
    this.submit.run(
      (key) => (a ? this.api.update(a.id, { ...body, version: a.version }) : this.api.add({ ...body, draft }, key)),
      (r) => {
        this.visible.set(false);
        this.toast.success(a ? `${r.code} saved` : draft ? `${r.code} saved as a draft` : `${r.code} added`, a ? undefined : r.name);
        this.saved.emit(r);
      },
    );
  }
}
