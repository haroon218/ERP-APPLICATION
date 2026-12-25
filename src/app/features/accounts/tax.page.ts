import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Observable, catchError, forkJoin, map, of } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { LookupApi } from '../../shared/data/lookup.api';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import { BadgeComponent, ButtonComponent, CardComponent, EmptyStateComponent, ErrorStateComponent, FormActionsComponent, FormFieldComponent, FormSectionComponent, IconComponent, PageHeaderComponent, SelectComponent, SkeletonComponent, TabsComponent } from '../../shared/ui';
import { dateOnly, monthRange } from '../../shared/util/dates';
import { csvName, saveText } from '../../shared/util/download';
import { listState, loadState, today } from '../../shared/util/load';
import { LINKS } from '../reports/link-style';
import { AppLink, docLink } from '../reports/report-links';
import { journalSource } from './ledger.api';
import { PeriodPickerComponent } from './period-picker';
import { sheetCsv } from './sheet';
import { TaxAssignFormComponent } from './tax-assign-form';
import { TaxCodeFormComponent } from './tax-code-form';
import { TaxGroupFormComponent } from './tax-group-form';
import { TREATMENTS, TaxApi, TaxAssignment, TaxCode, TaxEntry, TaxGroup, TaxSettings, TaxSummary, groupText, missingStarter } from './tax.api';

type Tab = 'return' | 'codes' | 'groups' | 'assign' | 'settings';

/**
 * Accounts → Tax: the monthly return (output tax, input tax, net payable) with the documents behind it,
 * the taxes and their rates over time, the groups a document line takes, who and what uses which group,
 * and how prices and rounding work.
 */
@Component({
  selector: 'erp-tax-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink, MoneyPipe, BadgeComponent, ButtonComponent, CardComponent, EmptyStateComponent, ErrorStateComponent, FormActionsComponent, FormFieldComponent, FormSectionComponent, IconComponent,
    PageHeaderComponent, SelectComponent, SkeletonComponent, TabsComponent, PeriodPickerComponent, TaxAssignFormComponent, TaxCodeFormComponent, TaxGroupFormComponent,
  ],
  template: `
    <erp-page-header title="Tax" subtitle="Sales tax, further tax, exempt and zero-rated supplies, withholding, and the monthly return">
      @if (canCreate && data.data() && starterLeft() && tab() !== 'return') {
        <button erp-button type="button" [loading]="busy()" (click)="starter()">Add Pakistan sales tax set</button>
      }
      @if (tab() === 'return' && summary.data()?.rows?.length) {
        <button erp-button type="button" (click)="download()"><erp-icon name="download" [size]="16" /> Download</button>
      }
      @if (canCreate && tab() === 'codes') {
        <button erp-button variant="primary" type="button" (click)="openCode(null)">Add tax</button>
      }
      @if (canCreate && tab() === 'groups') {
        <button erp-button variant="primary" type="button" (click)="openGroup(null)">Add group</button>
      }
      @if (canEdit && tab() === 'assign') {
        <button erp-button variant="primary" type="button" (click)="openAssign(null)">Set a tax</button>
      }
    </erp-page-header>
    <erp-tabs [tabs]="tabs" [active]="tab()" (activeChange)="go($event)" />

    @if (data.error(); as err) {
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (!data.data()) {
      <erp-card><erp-skeleton [lines]="6" height="28px" /></erp-card>
    } @else {
      @switch (tab()) {
        @case ('return') {
          @if (summary.data(); as r) {
            <div class="kpis">
              <div><b>{{ r.output_tax | money }}</b><span>Output tax, on sales</span></div>
              <div><b>{{ r.input_tax_recoverable | money }}</b><span>Input tax to claim, on purchases</span></div>
              <div><b>{{ r.net_payable.replace('-', '') | money }}</b><span>{{ r.net_payable.startsWith('-') ? 'Carried to next month' : 'Sales tax to pay' }}</span></div>
              <div><b>{{ r.withholding_payable | money }}</b><span>Withholding tax to deposit</span></div>
            </div>
          }
          <div class="doc-stack">
            <erp-card [flush]="true">
              <div class="toolbar"><erp-period-picker [(from)]="from" [(to)]="to" /></div>
              @if (summary.error(); as err) {
                <erp-error-state [problem]="err" (retry)="loadReturn()" />
              } @else if (!summary.data()) {
                <div class="pad"><erp-skeleton [lines]="4" height="26px" /></div>
              } @else if (!summary.data()!.rows.length) {
                <erp-empty-state title="No taxed documents in these dates" [message]="codes().length ? 'Choose another period, or check the default groups under Settings.' : 'Add your taxes first, then choose the default group for sales and purchases.'">
                  @if (!codes().length && canCreate) {
                    <button erp-button variant="primary" type="button" (click)="go('codes')">Set up taxes</button>
                  }
                </erp-empty-state>
              } @else {
                <div class="scroll">
                  <table class="erp-table" aria-label="Tax return">
                    <thead><tr><th>Tax</th><th>On</th><th class="num">Value of supplies</th><th class="num">Tax</th><th class="num">Claimable</th></tr></thead>
                    <tbody>
                      @for (x of summary.data()!.rows; track $index) {
                        <tr><td>{{ x.name }} <span class="muted">&nbsp;{{ x.code }}</span></td><td>{{ side(x.direction) }}</td><td class="num">{{ x.base | money }}</td><td class="num">{{ x.amount | money }}</td><td class="num">{{ x.recoverable | money }}</td></tr>
                      }
                    </tbody>
                  </table>
                </div>
              }
            </erp-card>
            @if (register.rows().length) {
              <erp-card title="Documents behind it" subtitle="Every taxed line posted in these dates" [flush]="true">
                <div class="scroll">
                  <table class="erp-table" aria-label="Tax register">
                    <thead><tr><th>Date</th><th>Document</th><th>From</th><th>Tax</th><th class="num">Rate</th><th class="num">Value</th><th class="num">Tax</th></tr></thead>
                    <tbody>
                      @for (e of register.rows(); track e.id) {
                        <tr><td>{{ day(e.doc_date) }}</td><td>
                            @if (doc(e); as l) {
                              <a [routerLink]="l.route">{{ e.doc_no }}</a>
                            } @else {
                              {{ e.doc_no }}
                            }
                          </td><td>{{ source(e) }}</td><td>{{ e.code }}</td><td class="num">{{ e.rate }}%</td><td class="num">{{ e.base | money }}</td><td class="num">{{ e.amount | money }}</td></tr>
                      }
                    </tbody>
                  </table>
                </div>
                @if (register.hasMore()) {
                  <div class="pad"><button erp-button size="sm" type="button" [loading]="register.loading()" (click)="register.more()">Load more</button></div>
                }
              </erp-card>
            }
          </div>
        }
        @case ('codes') {
          <erp-card [flush]="true">
            @if (!codes().length) {
              <erp-empty-state title="No taxes yet" message="Add the Pakistan sales tax set (sales tax, further tax, zero-rated, exempt, withholding), or add each tax yourself.">
                @if (canCreate) {
                  <button erp-button variant="primary" type="button" [loading]="busy()" (click)="starter()">Add Pakistan sales tax set</button>
                }
              </erp-empty-state>
            } @else {
              <div class="scroll">
                <table class="erp-table" aria-label="Taxes">
                  <thead><tr><th>Tax</th><th>Code</th><th>Kind</th><th class="num">Rate today</th><th>Input tax</th><th>Status</th></tr></thead>
                  <tbody>
                    @for (c of codes(); track c.id) {
                      <tr class="click" tabindex="0" (click)="openCode(c)" (keydown.enter)="openCode(c)">
                        <td><strong>{{ c.name }}</strong></td>
                        <td>{{ c.code }}</td>
                        <td>{{ c.kind === 'withholding' ? 'Withholding' : treatment(c.treatment) }}</td>
                        <td class="num">{{ c.rate != null ? c.rate + '%' : '' }}</td>
                        <td>{{ c.kind === 'withholding' ? '' : c.recoverable ? 'Claimable' : 'Not claimable' }}</td>
                        <td><erp-badge [tone]="c.active ? 'success' : 'neutral'">{{ c.active ? 'In use' : 'Not used' }}</erp-badge></td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            }
          </erp-card>
        }
        @case ('groups') {
          <erp-card [flush]="true">
            @if (!groups().length) {
              <erp-empty-state title="No tax groups yet" message="A group is what a document line is taxed with, for example sales tax plus further tax." />
            } @else {
              <div class="scroll">
                <table class="erp-table" aria-label="Tax groups">
                  <thead><tr><th>Group</th><th>Code</th><th>Taxes in it</th><th>Used as</th><th>Status</th></tr></thead>
                  <tbody>
                    @for (g of groups(); track g.id) {
                      <tr class="click" tabindex="0" (click)="openGroup(g)" (keydown.enter)="openGroup(g)">
                        <td><strong>{{ g.name }}</strong></td><td>{{ g.code }}</td><td>{{ gtext(g) }}</td><td>{{ usedAs(g) }}</td>
                        <td><erp-badge [tone]="g.active ? 'success' : 'neutral'">{{ g.active ? 'In use' : 'Not used' }}</erp-badge></td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            }
          </erp-card>
        }
        @case ('assign') {
          <p class="muted lead">A line takes its group from the item, else its category, else the customer or vendor, else the default under Settings.</p>
          <erp-card [flush]="true">
            @if (!assignments().length) {
              <erp-empty-state title="Every line takes the default group" message="Set a tax for an exempt medicine, a zero-rated export customer or a category with its own rate." />
            } @else {
              <div class="scroll">
                <table class="erp-table" aria-label="Tax assignments">
                  <thead><tr><th>For</th><th>What</th><th>On sales</th><th>On purchases</th><th>Withholding</th><th>Exempt</th><th><span class="sr-only">Action</span></th></tr></thead>
                  <tbody>
                    @for (a of assignments(); track a.target_type + a.target_id) {
                      <tr>
                        <td><strong>{{ names()[a.target_id] || '…' }}</strong></td>
                        <td>{{ targetName(a.target_type) }}</td>
                        <td>{{ groupName(a.sales_group_id) }}</td>
                        <td>{{ groupName(a.purchase_group_id) }}</td>
                        <td>{{ codeName(a.withholding_code_id) }}</td>
                        <td>{{ a.exempt ? 'Yes' + (a.exemption_ref ? ' · ' + a.exemption_ref : '') : '' }}</td>
                        <td class="act">
                          @if (canEdit) {
                            <button erp-button size="sm" variant="ghost" type="button" (click)="openAssign(a)">Change</button>
                          }
                          @if (canDelete) {
                            <button erp-button size="sm" variant="ghost" type="button" (click)="unassign(a)">Remove</button>
                          }
                        </td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            }
          </erp-card>
        }
        @case ('settings') {
          @if (settings(); as s) {
            <div class="set">
              <erp-card [flush]="true">
                <erp-form-section title="Default tax" help="Used when the item, its category and the party say nothing else.">
                  <erp-form-field label="On sales"><erp-select [options]="groupOptions()" [value]="s.default_sales_group_id" (valueChange)="setS({ default_sales_group_id: $event })" [clearable]="true" placeholder="No tax" ariaLabel="Default sales group" /></erp-form-field>
                  <erp-form-field label="On purchases"><erp-select [options]="groupOptions()" [value]="s.default_purchase_group_id" (valueChange)="setS({ default_purchase_group_id: $event })" [clearable]="true" placeholder="No tax" ariaLabel="Default purchase group" /></erp-form-field>
                  @if (!groups().length) {
                    <p class="muted full"><a [routerLink]="[]" [queryParams]="{ tab: 'groups' }">Add a tax group</a> to choose one here.</p>
                  }
                </erp-form-section>
                <erp-form-section title="Prices" help="Shop shelf prices normally include tax; wholesale prices do not.">
                  <label class="chk full"><button type="button" class="sw" role="switch" [attr.aria-checked]="s.sales_prices_include_tax" aria-label="Sale prices include tax" (click)="setS({ sales_prices_include_tax: !s.sales_prices_include_tax })"><i></i></button> Sale prices already include tax</label>
                  <label class="chk full"><button type="button" class="sw" role="switch" [attr.aria-checked]="s.purchase_prices_include_tax" aria-label="Purchase prices include tax" (click)="setS({ purchase_prices_include_tax: !s.purchase_prices_include_tax })"><i></i></button> Purchase prices already include tax</label>
                </erp-form-section>
                <erp-form-section title="Rounding" help="Where paisa are rounded off.">
                  <erp-form-field label="Round tax"><erp-select [options]="roundings" [value]="s.rounding" (valueChange)="setS({ rounding: $event ?? 'line' })" ariaLabel="Rounding" /></erp-form-field>
                </erp-form-section>
              </erp-card>
              @if (canEdit) {
                <erp-form-actions>
                  <span form-info class="muted">{{ dirty() ? 'Not saved yet' : 'Applies to documents saved from now on' }}</span>
                  <button erp-button variant="primary" type="button" [disabled]="!dirty()" [loading]="busy()" (click)="saveSettings()">Save settings</button>
                </erp-form-actions>
              }
            </div>
          }
        }
      }
    }

    <erp-tax-code-form [id]="codeId()" [(visible)]="codeOpen" (saved)="load()" />
    <erp-tax-group-form [group]="group()" [codes]="codes()" [(visible)]="groupOpen" (saved)="load()" />
    <erp-tax-assign-form [edit]="assign()" [codes]="codes()" [groups]="groups()" [categories]="categories()" [(visible)]="assignOpen" (saved)="load()" />
  `,
  styles: [
    LINKS,
    `
    .pad {
      padding: var(--sp-3) var(--sp-4);
    }
    .scroll {
      overflow-x: auto;
    }
    .scroll table {
      min-width: 720px;
    }
    .click {
      cursor: pointer;
    }
    .act {
      width: 1%;
      white-space: nowrap;
    }
    .lead {
      margin: 0 0 var(--sp-3);
      font-size: 13px;
    }
    .set {
      display: grid;
      gap: var(--sp-4);
      max-width: 940px;
    }
    .chk {
      display: flex;
      gap: var(--sp-2);
      align-items: center;
    }
  `,
  ],
})
export class TaxPage {
  private readonly api = inject(TaxApi);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  private readonly ctx = inject(ContextStore);
  private readonly auth = inject(AuthStore);
  private readonly lookups = inject(LookupApi);
  protected readonly canCreate = this.auth.can('acct.tax.create');
  protected readonly canEdit = this.auth.can('acct.tax.edit');
  protected readonly canDelete = this.auth.can('acct.tax.delete');
  readonly tabParam = input<string | undefined>(undefined, { alias: 'tab' });

  protected readonly tabs = [
    { id: 'return', label: 'Return' },
    { id: 'codes', label: 'Taxes and rates' },
    { id: 'groups', label: 'Groups' },
    { id: 'assign', label: 'Items and parties' },
    { id: 'settings', label: 'Settings' },
  ];
  protected readonly tab = computed<Tab>(() => (this.tabs.some((t) => t.id === this.tabParam()) ? (this.tabParam() as Tab) : 'return'));
  protected readonly roundings = [
    { value: 'line', label: 'On each line' },
    { value: 'document', label: 'On the document total' },
  ];
  protected readonly busy = signal(false);

  protected readonly data = loadState<{ codes: TaxCode[]; groups: TaxGroup[]; settings: TaxSettings; assignments: TaxAssignment[] }>();
  protected readonly codes = computed(() => this.data.data()?.codes ?? []);
  protected readonly groups = computed(() => this.data.data()?.groups ?? []);
  protected readonly assignments = computed(() => this.data.data()?.assignments ?? []);
  protected readonly settings = signal<TaxSettings | null>(null);
  protected readonly dirty = computed(() => JSON.stringify(this.settings()) !== JSON.stringify(this.data.data()?.settings ?? null));
  protected readonly groupOptions = computed(() => this.groups().filter((g) => g.active).map((g) => ({ value: g.id, label: g.name })));
  protected readonly starterLeft = computed(() => {
    const m = missingStarter(this.codes(), this.groups());
    return m.codes.length + m.groups.length > 0;
  });
  protected readonly categories = signal<{ value: string; label: string }[]>([]);
  /** Names of the items, categories and parties that have their own tax. */
  protected readonly names = signal<Record<string, string>>({});

  protected readonly codeOpen = signal(false);
  protected readonly codeId = signal<string | null>(null);
  protected readonly groupOpen = signal(false);
  protected readonly group = signal<TaxGroup | null>(null);
  protected readonly assignOpen = signal(false);
  protected readonly assign = signal<{ name: string; a: TaxAssignment } | null>(null);

  protected readonly from = signal(monthRange(today()).from);
  protected readonly to = signal(today());
  protected readonly summary = loadState<TaxSummary>();
  protected readonly register = listState<TaxEntry>((c) => this.api.register(this.from(), this.to(), c));

  constructor() {
    this.lookups.categories().subscribe({
      next: (cs) => {
        this.categories.set(cs.map((c) => ({ value: c.id, label: c.name })));
        this.names.update((n) => ({ ...n, ...Object.fromEntries(cs.map((c) => [c.id, c.name])) }));
      },
      error: () => undefined,
    });
    effect(() => {
      this.ctx.companyId();
      untracked(() => this.load());
    });
    effect(() => {
      this.ctx.companyId();
      this.from();
      this.to();
      if (this.tab() === 'return') untracked(() => this.loadReturn());
    });
  }

  protected load(): void {
    this.data.run(forkJoin({ codes: this.api.codes(), groups: this.api.groups(), settings: this.api.settings(), assignments: this.api.assignments() }), (d) => {
      this.settings.set(d.settings);
      this.nameAll(d.assignments);
    });
  }

  private nameAll(list: TaxAssignment[]): void {
    const todo = list.filter((a) => a.target_type !== 'category' && !this.names()[a.target_id]);
    if (!todo.length) return;
    forkJoin(
      todo.map((a) => {
        const found: Observable<{ name: string }> = a.target_type === 'item' ? this.lookups.item(a.target_id) : this.lookups.party(a.target_id);
        return found.pipe(
          map((x) => x.name),
          catchError(() => of('Removed')),
          map((name) => [a.target_id, name] as const),
        );
      }),
    ).subscribe((pairs) => this.names.update((n) => ({ ...n, ...Object.fromEntries(pairs) })));
  }

  protected loadReturn(): void {
    if (!this.from() || !this.to()) return;
    this.summary.run(this.api.summary(this.from(), this.to()));
    this.register.reload();
  }

  protected go(tab: string): void {
    void this.router.navigate([], { queryParams: { tab } });
  }

  protected openCode(c: TaxCode | null): void {
    this.codeId.set(c?.id ?? null);
    this.codeOpen.set(true);
  }

  protected openGroup(g: TaxGroup | null): void {
    this.group.set(g);
    this.groupOpen.set(true);
  }

  protected openAssign(a: TaxAssignment | null): void {
    this.assign.set(a ? { a, name: this.names()[a.target_id] ?? '' } : null);
    this.assignOpen.set(true);
  }

  protected treatment(t: string): string {
    return TREATMENTS.find((x) => x.value === t)?.label.split(' (')[0] ?? t;
  }

  protected side(d: string): string {
    return d === 'output' || d === 'sales' ? 'Sales' : 'Purchases';
  }

  protected source(e: TaxEntry): string {
    return journalSource({ kind: '', source_type: e.source_type });
  }

  protected readonly doc = (e: TaxEntry): AppLink | null => docLink(e.source_type, e.source_id);

  protected day(s: string): string {
    return dateOnly(s);
  }

  protected gtext(g: TaxGroup): string {
    return groupText(g, this.codes());
  }

  protected usedAs(g: TaxGroup): string {
    const s = this.data.data()!.settings;
    return [g.id === s.default_sales_group_id && 'Default on sales', g.id === s.default_purchase_group_id && 'Default on purchases'].filter(Boolean).join(', ');
  }

  protected groupName(id: string | null): string {
    return id ? (this.groups().find((g) => g.id === id)?.name ?? '') : 'Default';
  }

  protected codeName(id: string | null): string {
    return id ? (this.codes().find((c) => c.id === id)?.name ?? '') : '';
  }

  protected targetName(t: string): string {
    return { item: 'Item', category: 'Category', party: 'Customer or vendor' }[t] ?? t;
  }

  protected starter(): void {
    this.busy.set(true);
    this.api.addStarter(missingStarter(this.codes(), this.groups()), today(), this.codes()).subscribe({
      next: (n) => this.done(`${n} taxes and groups added`, 'Choose the defaults under Settings.'),
      error: (e: unknown) => {
        this.fail(e);
        this.load();
      },
    });
  }

  protected unassign(a: TaxAssignment): void {
    this.api.removeAssignment(a).subscribe({ next: () => this.done('Back to the default group'), error: (e: unknown) => this.fail(e) });
  }

  protected setS(change: Partial<TaxSettings>): void {
    this.settings.update((s) => (s ? { ...s, ...change } : s));
  }

  protected saveSettings(): void {
    this.busy.set(true);
    this.api.saveSettings(this.settings()!).subscribe({ next: () => this.done('Tax settings saved'), error: (e: unknown) => this.fail(e) });
  }

  protected download(): void {
    const n = (label: string): { label: string; num: true } => ({ label, num: true });
    const rows = this.summary.data()!.rows.map((x) => ({ kind: 'line' as const, cells: [x.name, x.code, this.side(x.direction), x.base, x.amount, x.recoverable] }));
    saveText(csvName('tax return', this.to()), sheetCsv([{ label: 'Tax return', columns: [{ label: 'Tax' }, { label: 'Code' }, { label: 'On' }, n('Value'), n('Tax'), n('Claimable')], rows }]));
  }

  private done(msg: string, detail = ''): void {
    this.busy.set(false);
    this.toast.success(msg, detail);
    this.load();
  }

  private fail(e: unknown): void {
    this.busy.set(false);
    this.toast.problem(toProblem(e));
  }
}
