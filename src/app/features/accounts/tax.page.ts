import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { forkJoin } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { ItemRef, LookupApi, PartyRef, itemLabel, partyLabel } from '../../shared/data/lookup.api';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import {
  AutocompleteComponent,
  BadgeComponent,
  ButtonComponent,
  CardComponent,
  DecimalInputComponent,
  DialogComponent,
  ErrorStateComponent,
  FormFieldComponent,
  InputComponent,
  PageHeaderComponent,
  SelectComponent,
  SkeletonComponent,
  TabsComponent,
} from '../../shared/ui';
import { loadState, today } from '../../shared/util/load';
import { TREATMENTS, TaxApi, TaxAssignment, TaxCode, TaxGroup, TaxSettings, TaxSummary, groupText, missingStarter, taxCodeProblem } from './tax.api';

type Tab = 'codes' | 'groups' | 'assign' | 'settings' | 'return';

/**
 * Accounts → Tax: the taxes the company charges and pays (sales tax, further tax, zero-rated and exempt
 * supplies, withholding), the groups a document line takes, which items, categories and parties use which
 * group, how prices and rounding work, and the monthly return figures (output tax, input tax, net payable).
 */
@Component({
  selector: 'erp-tax-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    MoneyPipe,
    AutocompleteComponent,
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    DecimalInputComponent,
    DialogComponent,
    ErrorStateComponent,
    FormFieldComponent,
    InputComponent,
    PageHeaderComponent,
    SelectComponent,
    SkeletonComponent,
    TabsComponent,
  ],
  template: `
    <erp-page-header title="Tax" subtitle="Sales tax, further tax, exempt and zero-rated supplies, withholding, and the monthly return">
      @if (canCreate && starterLeft()) {
        <button erp-button type="button" [loading]="busy()" (click)="starter()">Add Pakistan sales tax set</button>
      }
    </erp-page-header>
    <erp-tabs [tabs]="tabs" [active]="tab()" (activeChange)="tab.set($any($event))" />

    @if (data.error(); as err) {
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (!data.data()) {
      <erp-card><erp-skeleton [lines]="6" height="28px" /></erp-card>
    } @else {
      @switch (tab()) {
        @case ('codes') {
          <erp-card [flush]="true">
            <div class="head">
              <span class="muted">A rate change is added from a date; documents before it keep the old rate.</span>
              @if (canCreate) {<button erp-button size="sm" variant="primary" type="button" (click)="editCode(null)">Add tax</button>}
            </div>
            <table class="erp-table" aria-label="Taxes">
              <thead><tr><th>Code</th><th>Name</th><th>Kind</th><th class="num">Rate today</th><th>Input claimable</th><th>Status</th></tr></thead>
              <tbody>
                @for (c of codes(); track c.id) {
                  <tr class="click" (click)="editCode(c)">
                    <td><strong>{{ c.code }}</strong></td>
                    <td>{{ c.name }}</td>
                    <td>{{ c.kind === 'withholding' ? 'Withholding' : treatment(c.treatment) }}</td>
                    <td class="num">{{ c.rate != null ? c.rate + '%' : '' }}</td>
                    <td>{{ c.recoverable ? 'Yes' : 'No' }}</td>
                    <td><erp-badge [tone]="c.active ? 'success' : 'neutral'">{{ c.active ? 'In use' : 'Not used' }}</erp-badge></td>
                  </tr>
                } @empty {
                  <tr><td colspan="6" class="muted">No taxes yet. Add the Pakistan sales tax set, or add each tax.</td></tr>
                }
              </tbody>
            </table>
          </erp-card>
        }
        @case ('groups') {
          <erp-card [flush]="true">
            <div class="head">
              <span class="muted">A line takes one group: from the item, else its category, else the customer or vendor, else the default.</span>
              @if (canCreate) {<button erp-button size="sm" variant="primary" type="button" (click)="editGroup(null)">Add group</button>}
            </div>
            <table class="erp-table" aria-label="Tax groups">
              <thead><tr><th>Code</th><th>Name</th><th>Taxes in it</th><th>Status</th></tr></thead>
              <tbody>
                @for (g of groups(); track g.id) {
                  <tr class="click" (click)="editGroup(g)">
                    <td><strong>{{ g.code }}</strong></td><td>{{ g.name }}</td><td>{{ gtext(g) }}</td>
                    <td><erp-badge [tone]="g.active ? 'success' : 'neutral'">{{ g.active ? 'In use' : 'Not used' }}</erp-badge></td>
                  </tr>
                } @empty {
                  <tr><td colspan="4" class="muted">No groups yet.</td></tr>
                }
              </tbody>
            </table>
          </erp-card>
        }
        @case ('assign') {
          <erp-card title="Set the tax of an item, category or party">
            <div class="grid">
              <erp-form-field label="For"><erp-select [options]="targets" [value]="aType()" (valueChange)="aType.set($event ?? 'item'); aItem.set(null); aParty.set(null); aCat.set(null)" ariaLabel="Assign to" /></erp-form-field>
              @switch (aType()) {
                @case ('item') { <erp-form-field label="Item"><erp-autocomplete [search]="lookups.searchItems" [display]="itemLabel" [(selected)]="aItem" ariaLabel="Item" /></erp-form-field> }
                @case ('customer') { <erp-form-field label="Customer"><erp-autocomplete [search]="lookups.searchCustomers" [display]="partyLabel" [(selected)]="aParty" ariaLabel="Customer" /></erp-form-field> }
                @case ('vendor') { <erp-form-field label="Vendor"><erp-autocomplete [search]="lookups.searchVendors" [display]="partyLabel" [(selected)]="aParty" ariaLabel="Vendor" /></erp-form-field> }
                @default { <erp-form-field label="Category"><erp-select [options]="categories()" [value]="aCat()" (valueChange)="aCat.set($event)" ariaLabel="Category" /></erp-form-field> }
              }
              <erp-form-field label="On sales"><erp-select [options]="groupOptions()" [value]="aSales()" (valueChange)="aSales.set($event)" [clearable]="true" placeholder="Default" ariaLabel="Sales group" /></erp-form-field>
              <erp-form-field label="On purchases"><erp-select [options]="groupOptions()" [value]="aBuy()" (valueChange)="aBuy.set($event)" [clearable]="true" placeholder="Default" ariaLabel="Purchase group" /></erp-form-field>
              <label class="chk"><input type="checkbox" [checked]="aExempt()" (change)="aExempt.set($any($event.target).checked)" /> Exempt (e.g. a buyer with an exemption certificate)</label>
              @if (aExempt()) {<erp-form-field label="Certificate or reference"><erp-input [(value)]="aRef" ariaLabel="Exemption reference" /></erp-form-field>}
            </div>
            <div class="go"><button erp-button variant="primary" type="button" [disabled]="!canEdit" [loading]="busy()" (click)="assign()">Save</button></div>
          </erp-card>
          <erp-card title="Set so far" [flush]="true">
            <table class="erp-table" aria-label="Tax assignments">
              <thead><tr><th>For</th><th>On sales</th><th>On purchases</th><th>Exempt</th><th></th></tr></thead>
              <tbody>
                @for (a of assignments(); track a.target_type + a.target_id) {
                  <tr>
                    <td>{{ targetName(a.target_type) }}</td>
                    <td>{{ groupName(a.sales_group_id) }}</td>
                    <td>{{ groupName(a.purchase_group_id) }}</td>
                    <td>{{ a.exempt ? 'Yes' + (a.exemption_ref ? ' · ' + a.exemption_ref : '') : '' }}</td>
                    <td class="act">@if (canDelete) {<button erp-button size="sm" variant="ghost" type="button" (click)="unassign(a)">Remove</button>}</td>
                  </tr>
                } @empty {
                  <tr><td colspan="5" class="muted">Nothing set: every line takes the default group.</td></tr>
                }
              </tbody>
            </table>
          </erp-card>
        }
        @case ('settings') {
          @if (settings(); as s) {
            <erp-card>
              <div class="grid">
                <erp-form-field label="Default on sales"><erp-select [options]="groupOptions()" [value]="s.default_sales_group_id" (valueChange)="setS({ default_sales_group_id: $event })" [clearable]="true" placeholder="No tax" ariaLabel="Default sales group" /></erp-form-field>
                <erp-form-field label="Default on purchases"><erp-select [options]="groupOptions()" [value]="s.default_purchase_group_id" (valueChange)="setS({ default_purchase_group_id: $event })" [clearable]="true" placeholder="No tax" ariaLabel="Default purchase group" /></erp-form-field>
                <label class="chk"><input type="checkbox" [checked]="s.sales_prices_include_tax" (change)="setS({ sales_prices_include_tax: $any($event.target).checked })" /> Sale prices already include tax (shop shelf prices)</label>
                <label class="chk"><input type="checkbox" [checked]="s.purchase_prices_include_tax" (change)="setS({ purchase_prices_include_tax: $any($event.target).checked })" /> Purchase prices include tax</label>
                <erp-form-field label="Round tax"><erp-select [options]="roundings" [value]="s.rounding" (valueChange)="setS({ rounding: $event ?? 'line' })" ariaLabel="Rounding" /></erp-form-field>
              </div>
              <div class="go"><button erp-button variant="primary" type="button" [disabled]="!canEdit" [loading]="busy()" (click)="saveSettings()">Save settings</button></div>
            </erp-card>
          }
        }
        @case ('return') {
          <erp-card title="Sales tax return">
            <div class="grid three">
              <erp-form-field label="From"><erp-input type="date" [(value)]="from" ariaLabel="From date" /></erp-form-field>
              <erp-form-field label="To"><erp-input type="date" [(value)]="to" ariaLabel="To date" /></erp-form-field>
            </div>
            @if (summary.data(); as r) {
              <table class="erp-table" aria-label="Tax return">
                <thead><tr><th>Tax</th><th>On</th><th class="num">Value</th><th class="num">Tax</th><th class="num">Claimable</th></tr></thead>
                <tbody>
                  @for (x of r.rows; track $index) {
                    <tr><td>{{ x.name }} <span class="muted">{{ x.code }}</span></td><td>{{ x.direction === 'output' || x.direction === 'sales' ? 'Sales' : 'Purchases' }}</td><td class="num">{{ x.base | money }}</td><td class="num">{{ x.amount | money }}</td><td class="num">{{ x.recoverable | money }}</td></tr>
                  } @empty {
                    <tr><td colspan="5" class="muted">No taxed documents in these dates.</td></tr>
                  }
                </tbody>
                <tfoot>
                  <tr><th colspan="3">Output tax (on sales)</th><th class="num">{{ r.output_tax | money }}</th><th></th></tr>
                  <tr><th colspan="3">Less: input tax claimable (on purchases)</th><th class="num">{{ r.input_tax_recoverable | money }}</th><th></th></tr>
                  <tr class="total"><th colspan="3">{{ r.net_payable.startsWith('-') ? 'Excess input tax, carried to next month' : 'Sales tax payable' }}</th><th class="num">{{ r.net_payable | money }}</th><th></th></tr>
                  <tr><th colspan="3">Withholding tax to deposit</th><th class="num">{{ r.withholding_payable | money }}</th><th></th></tr>
                </tfoot>
              </table>
            }
          </erp-card>
        }
      }
    }

    <erp-dialog [title]="code() ? 'Tax ' + code()!.code : 'New tax'" [(visible)]="codeOpen" width="600px">
      <div class="grid">
        <erp-form-field label="Code" [required]="true"><erp-input [(value)]="cCode" [disabled]="!!code()" ariaLabel="Tax code" /></erp-form-field>
        <erp-form-field label="Name" [required]="true"><erp-input [(value)]="cName" ariaLabel="Tax name" /></erp-form-field>
        <erp-form-field label="Kind"><erp-select [options]="kinds" [value]="cKind()" (valueChange)="cKind.set($event ?? 'tax')" [disabled]="!!code()" ariaLabel="Tax kind" /></erp-form-field>
        @if (cKind() === 'tax') {
          <erp-form-field label="Supplies"><erp-select [options]="treatments" [value]="cTreat()" (valueChange)="cTreat.set($event ?? 'standard')" ariaLabel="Treatment" /></erp-form-field>
        }
        @if (!code()) {
          <erp-form-field label="Rate %" [required]="true"><erp-decimal-input [(value)]="cRate" [precision]="4" ariaLabel="Rate" /></erp-form-field>
          <erp-form-field label="From"><erp-input type="date" [(value)]="cFrom" ariaLabel="Rate from" /></erp-form-field>
        }
        <label class="chk"><input type="checkbox" [checked]="cRecover()" (change)="cRecover.set($any($event.target).checked)" /> Tax paid on purchases can be claimed back</label>
        @if (code()) {
          <label class="chk"><input type="checkbox" [checked]="cActive()" (change)="cActive.set($any($event.target).checked)" /> In use</label>
        }
      </div>
      @if (code(); as c) {
        <h4>Rates</h4>
        <table class="erp-table" aria-label="Rates">
          <thead><tr><th>From</th><th class="num">Rate</th></tr></thead>
          <tbody>
            @for (r of c.rates ?? []; track r.id) {<tr><td>{{ r.effective_from.slice(0, 10) }}</td><td class="num">{{ r.rate }}%</td></tr>}
          </tbody>
        </table>
        @if (canEdit) {
          <div class="grid">
            <erp-form-field label="New rate %"><erp-decimal-input [(value)]="nRate" [precision]="4" ariaLabel="New rate" /></erp-form-field>
            <erp-form-field label="From"><erp-input type="date" [(value)]="nFrom" ariaLabel="New rate from" /></erp-form-field>
          </div>
          <button erp-button size="sm" type="button" [disabled]="!nRate() || !nFrom()" [loading]="busy()" (click)="addRate(c)">Add rate</button>
        }
      }
      @if (problem(); as msg) {<p class="err" role="alert">{{ msg }}</p>}
      <div dialog-footer>
        <button erp-button type="button" (click)="codeOpen.set(false)">Close</button>
        <button erp-button variant="primary" type="button" [disabled]="code() ? !canEdit : !canCreate" [loading]="busy()" (click)="saveCode()">Save tax</button>
      </div>
    </erp-dialog>

    <erp-dialog [title]="group() ? 'Group ' + group()!.code : 'New tax group'" [(visible)]="groupOpen" width="560px">
      <div class="grid">
        <erp-form-field label="Code" [required]="true"><erp-input [(value)]="gCode" ariaLabel="Group code" /></erp-form-field>
        <erp-form-field label="Name" [required]="true"><erp-input [(value)]="gName" ariaLabel="Group name" /></erp-form-field>
      </div>
      <p class="muted">Taxes in the group, in order (a compound tax is charged on the ones before it):</p>
      <ul class="pick">
        @for (c of codes(); track c.id) {
          <li><label><input type="checkbox" [checked]="gCodes().includes(c.id)" (change)="toggleCode(c.id, $any($event.target).checked)" /> {{ c.name }} <span class="muted">{{ c.code }}{{ c.rate != null ? ' · ' + c.rate + '%' : '' }}</span></label></li>
        }
      </ul>
      @if (problem(); as msg) {<p class="err" role="alert">{{ msg }}</p>}
      <div dialog-footer>
        <button erp-button type="button" (click)="groupOpen.set(false)">Close</button>
        <button erp-button variant="primary" type="button" [disabled]="group() ? !canEdit : !canCreate" [loading]="busy()" (click)="saveGroup()">Save group</button>
      </div>
    </erp-dialog>
  `,
  styles: `
    .head {
      display: flex;
      justify-content: space-between;
      gap: var(--sp-3);
      align-items: center;
      padding: var(--sp-3);
    }
    .grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: var(--sp-3) var(--sp-4);
      align-items: end;
    }
    .grid.three {
      grid-template-columns: 180px 180px;
      margin-bottom: var(--sp-3);
    }
    .chk {
      display: flex;
      gap: var(--sp-2);
      align-items: center;
      font-size: 13px;
      cursor: pointer;
    }
    .go {
      display: flex;
      justify-content: flex-end;
      margin-top: var(--sp-3);
    }
    .click {
      cursor: pointer;
    }
    .act {
      width: 1%;
      text-align: right;
    }
    .pick {
      list-style: none;
      padding: 0;
      margin: 0;
      display: grid;
      gap: var(--sp-2);
    }
    .pick label {
      display: flex;
      gap: var(--sp-2);
      align-items: center;
      cursor: pointer;
    }
    .total th {
      border-top: 2px solid var(--text);
    }
    h4 {
      margin: var(--sp-4) 0 var(--sp-2);
    }
    .err {
      color: var(--danger);
      font-size: 13px;
    }
  `,
})
export class TaxPage {
  private readonly api = inject(TaxApi);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);
  protected readonly lookups = inject(LookupApi);
  protected readonly itemLabel = itemLabel;
  protected readonly partyLabel = partyLabel;
  protected readonly canCreate = this.auth.can('acct.tax.create');
  protected readonly canEdit = this.auth.can('acct.tax.edit');
  protected readonly canDelete = this.auth.can('acct.tax.delete');

  protected readonly tabs = [
    { id: 'codes', label: 'Taxes and rates' },
    { id: 'groups', label: 'Tax groups' },
    { id: 'assign', label: 'Items, categories, parties' },
    { id: 'settings', label: 'Settings' },
    { id: 'return', label: 'Return' },
  ];
  protected readonly treatments = TREATMENTS;
  protected readonly kinds = [
    { value: 'tax', label: 'Sales tax (charged on the invoice)' },
    { value: 'withholding', label: 'Withholding (deducted from the payment)' },
  ];
  protected readonly targets = [
    { value: 'item', label: 'An item' },
    { value: 'category', label: 'A category of items' },
    { value: 'customer', label: 'A customer' },
    { value: 'vendor', label: 'A vendor' },
  ];
  protected readonly roundings = [
    { value: 'line', label: 'On each line' },
    { value: 'document', label: 'On the document total' },
  ];
  protected readonly tab = signal<Tab>('codes');
  protected readonly busy = signal(false);
  protected readonly problem = signal<string | null>(null);

  protected readonly data = loadState<{ codes: TaxCode[]; groups: TaxGroup[]; settings: TaxSettings; assignments: TaxAssignment[] }>();
  protected readonly codes = computed(() => this.data.data()?.codes ?? []);
  protected readonly groups = computed(() => this.data.data()?.groups ?? []);
  protected readonly assignments = computed(() => this.data.data()?.assignments ?? []);
  protected readonly settings = signal<TaxSettings | null>(null);
  protected readonly groupOptions = computed(() => this.groups().filter((g) => g.active).map((g) => ({ value: g.id, label: g.name })));
  protected readonly starterLeft = computed(() => {
    const m = missingStarter(this.codes(), this.groups());
    return m.codes.length + m.groups.length > 0;
  });
  protected readonly categories = signal<{ value: string; label: string }[]>([]);

  protected readonly codeOpen = signal(false);
  protected readonly code = signal<TaxCode | null>(null);
  protected readonly cCode = signal('');
  protected readonly cName = signal('');
  protected readonly cKind = signal('tax');
  protected readonly cTreat = signal('standard');
  protected readonly cRate = signal('');
  protected readonly cFrom = signal(today());
  protected readonly cRecover = signal(true);
  protected readonly cActive = signal(true);
  protected readonly nRate = signal('');
  protected readonly nFrom = signal(today());

  protected readonly groupOpen = signal(false);
  protected readonly group = signal<TaxGroup | null>(null);
  protected readonly gCode = signal('');
  protected readonly gName = signal('');
  protected readonly gCodes = signal<string[]>([]);

  protected readonly aType = signal<string>('item');
  protected readonly aItem = signal<ItemRef | null>(null);
  protected readonly aParty = signal<PartyRef | null>(null);
  protected readonly aCat = signal<string | null>(null);
  protected readonly aSales = signal<string | null>(null);
  protected readonly aBuy = signal<string | null>(null);
  protected readonly aExempt = signal(false);
  protected readonly aRef = signal('');

  protected readonly from = signal(`${today().slice(0, 7)}-01`);
  protected readonly to = signal(today());
  protected readonly summary = loadState<TaxSummary>();

  constructor() {
    this.load();
    this.lookups.categories().subscribe({ next: (cs) => this.categories.set(cs.map((c) => ({ value: c.id, label: c.name }))), error: () => undefined });
    effect(() => {
      if (this.tab() !== 'return') return;
      const f = this.from();
      const t = this.to();
      untracked(() => this.summary.run(this.api.summary(f, t)));
    });
  }

  protected load(): void {
    this.data.run(forkJoin({ codes: this.api.codes(), groups: this.api.groups(), settings: this.api.settings(), assignments: this.api.assignments() }), (d) => this.settings.set(d.settings));
  }

  protected treatment(t: string): string {
    return TREATMENTS.find((x) => x.value === t)?.label.split(' (')[0] ?? t;
  }

  protected gtext(g: TaxGroup): string {
    return groupText(g, this.codes());
  }

  protected groupName(id: string | null): string {
    return id ? (this.groups().find((g) => g.id === id)?.name ?? '') : 'Default';
  }

  protected targetName(t: string): string {
    return t === 'party' ? 'A customer or vendor' : (this.targets.find((x) => x.value === t)?.label ?? t);
  }

  protected starter(): void {
    this.busy.set(true);
    this.api.addStarter(missingStarter(this.codes(), this.groups()), today(), this.codes()).subscribe({
      next: (n) => {
        this.busy.set(false);
        this.toast.success(`${n} taxes and groups added`, 'Choose the defaults under Settings.');
        this.load();
      },
      error: (e: unknown) => {
        this.busy.set(false);
        this.toast.problem(toProblem(e));
        this.load();
      },
    });
  }

  protected editCode(c: TaxCode | null): void {
    this.code.set(null);
    this.problem.set(null);
    this.cCode.set(c?.code ?? '');
    this.cName.set(c?.name ?? '');
    this.cKind.set(c?.kind ?? 'tax');
    this.cTreat.set(c?.treatment ?? 'standard');
    this.cRate.set('');
    this.cFrom.set(today());
    this.cRecover.set(c?.recoverable ?? true);
    this.cActive.set(c?.active ?? true);
    this.nRate.set('');
    this.nFrom.set(today());
    this.codeOpen.set(true);
    if (c) this.api.code(c.id).subscribe({ next: (full) => this.code.set(full), error: (e: unknown) => this.toast.problem(toProblem(e)) });
  }

  protected saveCode(): void {
    const c = this.code();
    const msg = taxCodeProblem({ code: this.cCode(), name: this.cName(), rate: this.cRate(), isNew: !c, treatment: this.cKind() === 'tax' ? this.cTreat() : 'standard' });
    this.problem.set(msg);
    if (msg) return;
    const body = { code: this.cCode().trim(), name: this.cName().trim(), kind: this.cKind(), treatment: this.cKind() === 'tax' ? this.cTreat() : 'standard', recoverable: this.cRecover() };
    this.busy.set(true);
    const src = c ? this.api.updateCode(c, { ...body, active: this.cActive() }) : this.api.createCode({ ...body, rate: this.cRate() || '0', effective_from: this.cFrom() });
    src.subscribe({ next: () => this.done('Tax saved', () => this.codeOpen.set(false)), error: (e: unknown) => this.fail(e) });
  }

  protected addRate(c: TaxCode): void {
    this.busy.set(true);
    this.api.addRate(c.id, this.nFrom(), this.nRate()).subscribe({
      next: (full) => {
        this.busy.set(false);
        this.code.set(full);
        this.nRate.set('');
        this.toast.success(`New rate ${full.rates?.slice(-1)[0]?.rate ?? ''}% added`);
        this.load();
      },
      error: (e: unknown) => this.fail(e),
    });
  }

  protected editGroup(g: TaxGroup | null): void {
    this.group.set(g);
    this.problem.set(null);
    this.gCode.set(g?.code ?? '');
    this.gName.set(g?.name ?? '');
    this.gCodes.set((g?.components ?? []).slice().sort((a, b) => a.sort_order - b.sort_order).map((c) => c.tax_code_id));
    this.groupOpen.set(true);
  }

  protected toggleCode(id: string, on: boolean): void {
    this.gCodes.update((ids) => (on ? [...ids.filter((x) => x !== id), id] : ids.filter((x) => x !== id)));
  }

  protected saveGroup(): void {
    if (!this.gCode().trim() || !this.gName().trim()) return this.problem.set('Give the group a code and a name.');
    if (!this.gCodes().length) return this.problem.set('Tick at least one tax.');
    this.busy.set(true);
    this.api
      .saveGroup(this.group(), { code: this.gCode().trim(), name: this.gName().trim(), tax_code_ids: this.gCodes() })
      .subscribe({ next: () => this.done('Group saved', () => this.groupOpen.set(false)), error: (e: unknown) => this.fail(e) });
  }

  protected assign(): void {
    const type = this.aType() === 'customer' || this.aType() === 'vendor' ? 'party' : this.aType();
    const id = type === 'item' ? this.aItem()?.id : type === 'party' ? this.aParty()?.id : this.aCat();
    if (!id) {
      this.toast.problem({ title: 'Choose what the tax is for', status: 422, code: 'target_required' });
      return;
    }
    this.busy.set(true);
    this.api
      .saveAssignment({ target_type: type, target_id: id, sales_group_id: this.aSales(), purchase_group_id: this.aBuy(), exempt: this.aExempt(), exemption_ref: this.aExempt() ? this.aRef().trim() : '', withholding_code_id: null })
      .subscribe({ next: () => this.done('Tax set'), error: (e: unknown) => this.fail(e) });
  }

  protected unassign(a: TaxAssignment): void {
    this.api.removeAssignment(a).subscribe({ next: () => this.done('Removed'), error: (e: unknown) => this.fail(e) });
  }

  protected setS(change: Partial<TaxSettings>): void {
    this.settings.update((s) => (s ? { ...s, ...change } : s));
  }

  protected saveSettings(): void {
    const s = this.settings();
    if (!s) return;
    this.busy.set(true);
    this.api.saveSettings(s).subscribe({ next: () => this.done('Tax settings saved'), error: (e: unknown) => this.fail(e) });
  }

  private done(msg: string, after?: () => void): void {
    this.busy.set(false);
    after?.();
    this.toast.success(msg);
    this.load();
  }

  private fail(e: unknown): void {
    this.busy.set(false);
    const p = toProblem(e);
    this.problem.set(p.detail ?? p.title);
    this.toast.problem(p);
  }
}
