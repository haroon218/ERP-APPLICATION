import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { DatePipe } from '@angular/common';
import { catchError, forkJoin, of } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { Category, ItemRef, LookupApi, itemDetail, itemLabel } from '../../shared/data/lookup.api';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import {
  AutocompleteComponent,
  BadgeComponent,
  ButtonComponent,
  CardComponent,
  DecimalInputComponent,
  DialogComponent,
  ErrorStateComponent,
  EmptyStateComponent,
  FormFieldComponent,
  IconComponent,
  InputComponent,
  PageHeaderComponent,
  SelectComponent,
  TabsComponent,
} from '../../shared/ui';
import { dec, sum, toFixed } from '../../shared/util/decimal';
import { today } from '../../shared/util/load';
import { COMMISSION_BASES, CommissionPage, CommissionRule, SalesDocsApi } from './orders.api';

const ZERO = '00000000-0000-0000-0000-000000000000';

/** Problem with a new rule, or null. */
export function ruleProblem(name: string, rate: string): string | null {
  if (!name.trim()) return 'Give the rule a name.';
  const r = dec(rate || 0);
  if (!r.gt(0) || r.gt(100)) return 'The rate is a percent between 0 and 100.';
  return null;
}

/**
 * Sell → Commissions. Rules give a salesperson (an employee; set on the customer) a percent of the sale
 * or of the profit, for one item, a category or everything. Every invoice line a rule covers accrues
 * its commission (Dr Sales Commission / Cr Commission Payable); returns take it back.
 */
@Component({
  selector: 'erp-commissions-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DatePipe,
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
    IconComponent,
    EmptyStateComponent,
    RouterLink,
    PageHeaderComponent,
    SelectComponent,
    TabsComponent,
  ],
  template: `
    <erp-page-header title="Commissions" subtitle="What salespeople earn on their sales">
      @if (tab() === 'rules' && canCreate) {<button erp-button variant="primary" type="button" (click)="startRule()"><erp-icon name="plus" [size]="16" />New rule</button>}
    </erp-page-header>
    <erp-tabs class="tabs" [tabs]="tabs" [active]="tab()" (activeChange)="tab.set($any($event))" />

    @if (error(); as err) {
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (tab() === 'earned') {
      <div class="kpis">
        <div><b>{{ page()?.total ?? '0' | money }}</b><span>Commission in these dates</span></div>
        <div><b>{{ sold() | money }}</b><span>Sales it was earned on</span></div>
        <div><b>{{ (page()?.salespeople ?? []).length }}</b><span>Salespeople</span></div>
      </div>
      <div class="doc-stack">
      <erp-card [flush]="true">
        <div class="toolbar">
          <erp-select class="filter" [options]="staffFilter()" [value]="person()" (valueChange)="person.set($event ?? '')" ariaLabel="Salesperson" />
          <erp-input class="filter" type="date" [(value)]="from" ariaLabel="From date" />
          <erp-input class="filter" type="date" [(value)]="to" ariaLabel="To date" />
        </div>
        <div class="scroll"><table class="erp-table" aria-label="Commission by salesperson">
          <thead><tr><th>Salesperson</th><th class="num">Invoices</th><th class="num">Sales</th><th class="num">Profit</th><th class="num">Earned</th><th class="num">Taken back</th><th class="num">Net</th></tr></thead>
          <tbody>
            @for (s of page()?.salespeople ?? []; track s.salesperson_id) {
              <tr>
                <td><strong>{{ name(s.salesperson_id) }}</strong></td>
                <td class="num">{{ s.invoices }}</td>
                <td class="num">{{ s.revenue_base | money }}</td>
                <td class="num">{{ s.profit_base | money }}</td>
                <td class="num">{{ s.accrued | money }}</td>
                <td class="num">{{ s.reversed | money }}</td>
                <td class="num"><strong>{{ s.net | money }}</strong></td>
              </tr>
            } @empty {
              <tr><td colspan="7"><erp-empty-state title="No commission in these dates" message="Make a rule, and choose the salesperson on the customer. Their next invoices earn it." /></td></tr>
            }
          </tbody>
        </table></div>
      </erp-card>
        @if (page()?.items?.length) {
          <erp-card title="Invoice by invoice" [flush]="true"><div class="scroll">
          <table class="erp-table" aria-label="Commission lines">
            <thead><tr><th>Date</th><th>Salesperson</th><th>Document</th><th>Basis</th><th class="num">On</th><th class="num">Rate</th><th class="num">Amount</th></tr></thead>
            <tbody>
              @for (e of page()!.items; track e.id) {
                <tr>
                  <td>{{ e.date | date: 'mediumDate' }}</td>
                  <td>{{ name(e.salesperson_id) }}</td>
                  <td>@if (e.invoice_id && e.invoice_id !== zero) {<a [routerLink]="['/sales/invoices', e.invoice_id]">{{ e.source_no }}</a>} @else {{{ e.source_no }}}</td>
                  <td>{{ basis(e.basis) }}</td>
                  <td class="num">{{ e.base_amount | money }}</td>
                  <td class="num">{{ e.rate }}%</td>
                  <td class="num">{{ e.amount | money }}</td>
                </tr>
              }
            </tbody>
          </table>
          </div></erp-card>
        }
      </div>
    } @else {
      <erp-card [flush]="true">
        <div class="toolbar">
          <span class="muted">The closest rule wins: a person's own before everyone's, an item before a category before everything.</span>
          <div class="end seg" role="group" aria-label="Show">
            <button type="button" [attr.aria-pressed]="!showAll()" (click)="showAll.set(false)">Active</button>
            <button type="button" [attr.aria-pressed]="showAll()" (click)="showAll.set(true)">All</button>
          </div>
        </div>
        <div class="scroll"><table class="erp-table" aria-label="Commission rules">
          <thead><tr><th>Rule</th><th>Salesperson</th><th>Applies to</th><th>Basis</th><th class="num">Rate</th><th>Status</th><th></th></tr></thead>
          <tbody>
            @for (r of rules(); track r.id) {
              <tr>
                <td><strong>{{ r.name }}</strong></td>
                <td>{{ r.salesperson_id ? name(r.salesperson_id) : 'Everyone' }}</td>
                <td>{{ appliesTo(r) }}</td>
                <td>{{ basis(r.basis) }}</td>
                <td class="num">{{ r.rate }}%</td>
                <td><erp-badge [tone]="r.is_active ? 'success' : 'neutral'">{{ r.is_active ? 'Active' : 'Stopped' }}</erp-badge></td>
                <td class="num">@if (r.is_active && canEdit) {<button erp-button size="sm" type="button" (click)="stopping.set(r)">Stop</button>}</td>
              </tr>
            } @empty {
              <tr><td colspan="7">
                <erp-empty-state title="No rules yet" message="A rule gives a salesperson a percent of the sale or of the profit.">
                  @if (canCreate) {<button erp-button variant="primary" type="button" (click)="startRule()">New rule</button>}
                </erp-empty-state>
              </td></tr>
            }
          </tbody>
        </table></div>
      </erp-card>
    }

    <erp-dialog [title]="'Stop ' + (stopping()?.name ?? '') + '?'" [visible]="!!stopping()" (visibleChange)="$event || stopping.set(null)">
      <p>New invoices earn nothing from this rule. What was already earned stays. A stopped rule cannot be started again; make a new one instead.</p>
      <div dialog-footer class="foot">
        <button erp-button type="button" (click)="stopping.set(null)">Go back</button>
        <button erp-button variant="danger" type="button" (click)="stop(stopping()!)">Stop rule</button>
      </div>
    </erp-dialog>

    <erp-dialog title="New commission rule" [side]="true" width="460px" [(visible)]="ruleOpen">
      <div class="doc-head">
        <erp-form-field label="Name" [required]="true"><erp-input [(value)]="rName" ariaLabel="Rule name" /></erp-form-field>
        <erp-form-field label="Salesperson"><erp-select [options]="staffRule()" [(value)]="rPerson" ariaLabel="Rule salesperson" /></erp-form-field>
        <erp-form-field label="Basis"><erp-select [options]="bases" [(value)]="rBasis" ariaLabel="Basis" /></erp-form-field>
        <erp-form-field label="Rate %" [required]="true"><erp-decimal-input [(value)]="rRate" [precision]="4" ariaLabel="Rate percent" /></erp-form-field>
        <erp-form-field label="Category" hint="Blank = every item."><erp-select [options]="categoryOptions()" [(value)]="rCategory" ariaLabel="Category" /></erp-form-field>
        <erp-form-field label="Or one item">
          <erp-autocomplete [search]="lookups.searchItems" [display]="itemLabel" [detail]="itemDetail" [(selected)]="rItem" placeholder="Any item" ariaLabel="Item" />
        </erp-form-field>
      </div>
      @if (rError()) {<p class="err" role="alert">{{ rError() }}</p>}
      <div dialog-footer class="foot">
        <button erp-button type="button" (click)="ruleOpen.set(false)">Go back</button>
        <button erp-button variant="primary" type="button" [loading]="busy()" (click)="saveRule()">Save rule</button>
      </div>
    </erp-dialog>
  `,
  styles: `
    .tabs { display: block; margin-bottom: var(--sp-4); }
    a { color: var(--brand-500); }
    .foot { display: flex; justify-content: flex-end; gap: var(--sp-2); }
    .scroll { overflow-x: auto; }
    @media (max-width: 720px) { .scroll > table { min-width: 620px; } }
    .err { color: var(--danger); }
  `,
})
export class CommissionsPage {
  private readonly api = inject(SalesDocsApi);
  private readonly toast = inject(ToastService);
  private readonly ctx = inject(ContextStore);
  private readonly auth = inject(AuthStore);
  protected readonly lookups = inject(LookupApi);
  protected readonly itemLabel = itemLabel;
  protected readonly itemDetail = itemDetail;
  protected readonly canCreate = this.auth.can('sales.commission.create');
  protected readonly canEdit = this.auth.can('sales.commission.edit');
  protected readonly bases = COMMISSION_BASES;
  protected readonly tabs = [
    { id: 'earned', label: 'Earned' },
    { id: 'rules', label: 'Rules' },
  ];
  protected readonly tab = signal<'earned' | 'rules'>('earned');

  protected readonly from = signal(`${today().slice(0, 8)}01`);
  protected readonly to = signal(today());
  protected readonly person = signal('');
  protected readonly showAll = signal(false);
  protected readonly page = signal<CommissionPage | null>(null);
  protected readonly sold = computed(() => toFixed(sum((this.page()?.salespeople ?? []).map((s) => s.revenue_base)), 2));
  protected readonly stopping = signal<CommissionRule | null>(null);
  protected readonly zero = ZERO;
  protected readonly rules = signal<CommissionRule[]>([]);
  protected readonly error = signal<ProblemDetails | null>(null);
  private readonly staff = signal<{ value: string; label: string }[]>([]);
  private readonly categories = signal<Category[]>([]);
  protected readonly staffFilter = computed(() => [{ value: '', label: 'Every salesperson' }, ...this.staff()]);
  protected readonly staffRule = computed(() => [{ value: '', label: 'Everyone' }, ...this.staff()]);
  protected readonly categoryOptions = computed(() => [{ value: '', label: 'Every item' }, ...this.categories().map((c) => ({ value: c.id, label: c.name }))]);

  protected readonly ruleOpen = signal(false);
  protected readonly rName = signal('');
  protected readonly rPerson = signal('');
  protected readonly rBasis = signal('revenue');
  protected readonly rRate = signal('');
  protected readonly rCategory = signal('');
  protected readonly rItem = signal<ItemRef | null>(null);
  protected readonly rError = signal('');
  protected readonly busy = signal(false);

  constructor() {
    forkJoin([
      this.api.salespeople(),
      this.lookups.categories().pipe(catchError(() => of([] as Category[]))),
    ]).subscribe(([e, c]) => {
      this.staff.set(e);
      this.categories.set(c);
    });
    effect(() => {
      this.from();
      this.to();
      this.person();
      this.showAll();
      this.ctx.companyId();
      this.load();
    });
  }

  protected load(): void {
    this.error.set(null);
    this.api.commissions(this.from(), this.to(), this.person() || null).subscribe({ next: (p) => this.page.set(p), error: (e: unknown) => this.error.set(toProblem(e)) });
    this.api.commissionRules(this.showAll()).subscribe({ next: (r) => this.rules.set(r), error: (e: unknown) => this.error.set(toProblem(e)) });
  }

  protected name(id: string): string {
    return this.staff().find((s) => s.value === id)?.label ?? 'Salesperson';
  }

  protected basis(b: string): string {
    return COMMISSION_BASES.find((x) => x.value === b)?.label ?? b;
  }

  protected appliesTo(r: CommissionRule): string {
    if (r.item_id && r.item_id !== ZERO) return 'One item';
    if (r.category_id && r.category_id !== ZERO) return this.categories().find((c) => c.id === r.category_id)?.name ?? 'A category';
    return 'Every item';
  }

  protected startRule(): void {
    this.rName.set('');
    this.rPerson.set('');
    this.rBasis.set('revenue');
    this.rRate.set('');
    this.rCategory.set('');
    this.rItem.set(null);
    this.rError.set('');
    this.ruleOpen.set(true);
  }

  protected saveRule(): void {
    const p = ruleProblem(this.rName(), this.rRate());
    if (p) return this.rError.set(p);
    this.busy.set(true);
    this.api
      .addCommissionRule({
        name: this.rName().trim(),
        salesperson_id: this.rPerson() || undefined,
        basis: this.rBasis(),
        rate: this.rRate(),
        item_id: this.rItem()?.id,
        category_id: this.rItem() ? undefined : this.rCategory() || undefined,
      })
      .subscribe({
        next: () => {
          this.busy.set(false);
          this.ruleOpen.set(false);
          this.toast.success('Rule saved', 'It applies to invoices from now on.');
          this.load();
        },
        error: (e: unknown) => {
          this.busy.set(false);
          const pr = toProblem(e);
          this.rError.set(pr.detail || pr.title);
        },
      });
  }

  protected stop(r: CommissionRule): void {
    this.stopping.set(null);
    this.api.deactivateRule(r.id).subscribe({
      next: () => {
        this.toast.success(`${r.name} stopped`);
        this.load();
      },
      error: (e: unknown) => this.toast.error('Not stopped', toProblem(e).detail),
    });
  }
}
