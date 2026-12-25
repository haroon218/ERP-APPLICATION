import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { catchError, of } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { LookupApi, PartyRef, Warehouse, partyDetail, partyLabel } from '../../shared/data/lookup.api';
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
import { dec } from '../../shared/util/decimal';
import { today } from '../../shared/util/load';
import { SalesDocsApi } from './orders.api';
import { RouteCustomer, SalesApi, SalesRoute, SalesTarget } from './sales.api';

/** Visit days, Monday = bit 1 … Sunday = bit 64 (as the API stores them). */
export const WEEK_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** "Mon, Wed, Fri" for the bits; "Every day" for 127; "No days" for 0. */
export function daysLabel(days: number): string {
  if (days === 127) return 'Every day';
  const out = WEEK_DAYS.filter((_, i) => days & (1 << i));
  return out.length ? out.join(', ') : 'No days';
}

/** Problem with a route form, or null. */
export function routeProblem(code: string, name: string): string | null {
  if (!code.trim()) return 'Give the route a code.';
  if (!name.trim()) return 'Give the route a name.';
  return null;
}

/** Moves item i of a list by d places (−1 up, +1 down); the list is returned unchanged at its ends. */
export function moved<T>(list: T[], i: number, d: number): T[] {
  const j = i + d;
  if (j < 0 || j >= list.length) return list;
  const out = [...list];
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

/**
 * Sell → Routes (X2, ADR-0049). A route has a salesperson, a van (a warehouse the van's stock lives in), visit days
 * and its customers in visit order; a Quick Sale on the route sells from the van. Targets: what each salesperson
 * should sell in a month against the invoices they made, less returns.
 */
@Component({
  selector: 'erp-sales-routes-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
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
    PageHeaderComponent,
    SelectComponent,
    TabsComponent,
  ],
  template: `
    <erp-page-header title="Routes and targets" subtitle="Van routes, the customers on each, and what each salesperson should sell">
      @if (tab() === 'routes') {<a erp-button [routerLink]="['/reports']" [queryParams]="{ report: 'sales.van_stock' }">Van settlement</a>}
      @if (tab() === 'targets') {<a erp-button [routerLink]="['/reports']" [queryParams]="{ report: 'sales.salesman_performance' }">Salesman performance</a>}
      @if (tab() === 'routes' && canCreate) {<button erp-button variant="primary" type="button" data-new-route (click)="startRoute(null)"><erp-icon name="plus" [size]="16" />New route</button>}
      @if (tab() === 'targets' && canSetTarget) {<button erp-button variant="primary" type="button" data-new-target (click)="startTarget(null)"><erp-icon name="plus" [size]="16" />Set a target</button>}
    </erp-page-header>
    <erp-tabs class="tabs" [tabs]="tabs()" [active]="tab()" (activeChange)="tab.set($any($event))" />

    @if (error(); as err) {
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (tab() === 'routes') {
      <div class="kpis">
        <div><b>{{ active().length }}</b><span>Active routes</span></div>
        <div><b>{{ todays() }}</b><span>To visit today</span></div>
        <div><b>{{ shops() }}</b><span>Customers on routes</span></div>
      </div>
      <erp-card [flush]="true"><div class="scroll">
        <table class="erp-table" aria-label="Routes">
          <thead><tr><th>Code</th><th>Route</th><th>Salesperson</th><th>Van</th><th>Visit days</th><th class="num">Customers</th><th>Status</th><th></th></tr></thead>
          <tbody>
            @for (r of routes(); track r.id) {
              <tr>
                <td>{{ r.code }}</td>
                <td><strong>{{ r.name }}</strong></td>
                <td>@if (r.salesperson_name) {{{ r.salesperson_name }}} @else {<span class="muted">Nobody yet</span>}</td>
                <td>@if (r.warehouse_name) {{{ r.warehouse_name }}} @else {<span class="muted">No van</span>}</td>
                <td class="nowrap">{{ days(r.days) }}</td>
                <td class="num">{{ r.customers }}</td>
                <td><erp-badge [tone]="r.is_active ? 'success' : 'neutral'">{{ r.is_active ? 'Active' : 'Stopped' }}</erp-badge></td>
                <td><div class="acts">
                  @if (canSell && r.is_active) {<a erp-button size="sm" variant="ghost" routerLink="/sales/quick" [queryParams]="{ route_id: r.id }">Sell</a>}
                  <button erp-button size="sm" type="button" (click)="openCustomers(r)">Customers</button>
                  @if (canEdit) {<button erp-button size="sm" type="button" (click)="startRoute(r)">Edit</button>}
                </div></td>
              </tr>
            } @empty {
              <tr><td colspan="8">
                <erp-empty-state title="No routes yet" message="A route groups the shops a salesperson visits, and the van they sell from.">
                  @if (canCreate) {<button erp-button variant="primary" type="button" (click)="startRoute(null)">New route</button>}
                </erp-empty-state>
              </td></tr>
            }
          </tbody>
        </table>
      </div></erp-card>
    } @else {
      <erp-card [flush]="true">
        <div class="toolbar">
          <erp-input class="filter" type="month" [(value)]="month" ariaLabel="Month" />
          <span class="muted">Sold is invoices after discounts, before tax, less returns.</span>
        </div>
        <div class="scroll"><table class="erp-table" aria-label="Targets">
          <thead><tr><th>Salesperson</th><th class="num">Target</th><th class="num">Sold</th><th>Reached</th><th></th></tr></thead>
          <tbody>
            @for (t of targets(); track t.salesperson_id) {
              <tr>
                <td><strong>{{ t.salesperson_name }}</strong></td>
                <td class="num">{{ t.target | money }}</td>
                <td class="num">{{ t.achieved | money }}</td>
                <td>
                  <div class="reach">
                    <progress max="100" [value]="bar(t)" [class.done]="reached(t)" [attr.aria-label]="t.salesperson_name + ' reached'"></progress>
                    <span>{{ t.percent }}%</span>
                  </div>
                </td>
                <td class="num">@if (canSetTarget) {<button erp-button size="sm" type="button" (click)="startTarget(t)">Change</button>}</td>
              </tr>
            } @empty {
              <tr><td colspan="5">
                <erp-empty-state title="No targets for this month" message="Set what each salesperson should sell and see here how far they are.">
                  @if (canSetTarget) {<button erp-button variant="primary" type="button" (click)="startTarget(null)">Set a target</button>}
                </erp-empty-state>
              </td></tr>
            }
          </tbody>
        </table></div>
      </erp-card>
    }

    <erp-dialog [title]="editing() ? 'Change route' : 'New route'" [side]="true" width="460px" [(visible)]="routeOpen">
      <div class="doc-head">
        <erp-form-field label="Code" [required]="true"><erp-input [(value)]="fCode" ariaLabel="Route code" /></erp-form-field>
        <erp-form-field label="Name" [required]="true"><erp-input [(value)]="fName" ariaLabel="Route name" /></erp-form-field>
        <erp-form-field label="Salesperson"><erp-select [options]="staffOptions()" [(value)]="fPerson" ariaLabel="Salesperson" /></erp-form-field>
        <erp-form-field label="Van" hint="The warehouse the van's stock is kept in."><erp-select [options]="vanOptions()" [(value)]="fVan" ariaLabel="Van" /></erp-form-field>
      </div>
      <p class="lbl">Visit days</p>
      <div class="days" role="group" aria-label="Visit days">
        @for (d of weekDays; track d; let i = $index) {
          <button type="button" [attr.aria-pressed]="dayOn(i)" (click)="toggleDay(i)">{{ d }}</button>
        }
      </div>
      <label class="active"><input type="checkbox" [checked]="fActive()" (change)="fActive.set($any($event.target).checked)" /> Active: the route can be chosen on a sale</label>
      @if (fError()) {<p class="err" role="alert">{{ fError() }}</p>}
      <div dialog-footer class="foot">
        <button erp-button type="button" (click)="routeOpen.set(false)">Go back</button>
        <button erp-button variant="primary" type="button" data-save-route [loading]="busy()" (click)="saveRoute()">Save route</button>
      </div>
    </erp-dialog>

    <erp-dialog [title]="'Customers on ' + (custRoute()?.name ?? '')" [side]="true" width="460px" [(visible)]="custOpen">
      <p class="muted">In visit order. A customer added here leaves any other route.</p>
      <ol class="cust">
        @for (c of custList(); track c.party_id; let i = $index) {
          <li>
            <span>{{ c.name }}</span>
            @if (canEdit) {
              <button type="button" class="x" (click)="custList.set(move(custList(), i, -1))" [attr.aria-label]="'Move ' + c.name + ' up'">↑</button>
              <button type="button" class="x" (click)="custList.set(move(custList(), i, 1))" [attr.aria-label]="'Move ' + c.name + ' down'">↓</button>
              <button type="button" class="x" (click)="removeCustomer(i)" [attr.aria-label]="'Remove ' + c.name">×</button>
            }
          </li>
        } @empty {
          <li class="muted">No customers on this route.</li>
        }
      </ol>
      @if (canEdit) {
        <erp-form-field label="Add a customer">
          <erp-autocomplete [search]="lookups.searchCustomers" [display]="partyLabel" [detail]="partyDetail" [selected]="custBox()" (picked)="addCustomer($event)" placeholder="Search customers" ariaLabel="Add a customer" />
        </erp-form-field>
      }
      @if (cError()) {<p class="err" role="alert">{{ cError() }}</p>}
      <div dialog-footer class="foot">
        <button erp-button type="button" (click)="custOpen.set(false)">Close</button>
        @if (canEdit) {<button erp-button variant="primary" type="button" data-save-customers [loading]="busy()" (click)="saveCustomers()">Save customers</button>}
      </div>
    </erp-dialog>

    <erp-dialog title="Monthly target" [side]="true" width="420px" [(visible)]="targetOpen">
      <div class="doc-head">
        <erp-form-field label="Salesperson" [required]="true"><erp-select [options]="staffOptions()" [(value)]="tPerson" ariaLabel="Target salesperson" /></erp-form-field>
        <erp-form-field label="Month" [required]="true"><erp-input type="month" [(value)]="tMonth" ariaLabel="Target month" /></erp-form-field>
        <erp-form-field label="Amount" hint="Zero removes the target."><erp-decimal-input [(value)]="tAmount" [precision]="2" ariaLabel="Target amount" /></erp-form-field>
      </div>
      @if (tError()) {<p class="err" role="alert">{{ tError() }}</p>}
      <div dialog-footer class="foot">
        <button erp-button type="button" (click)="targetOpen.set(false)">Go back</button>
        <button erp-button variant="primary" type="button" data-save-target [loading]="busy()" (click)="saveTarget()">Save target</button>
      </div>
    </erp-dialog>
  `,
  styles: `
    .tabs { display: block; margin-bottom: var(--sp-4); }
    .foot { display: flex; justify-content: flex-end; gap: var(--sp-2); }
    .scroll { overflow-x: auto; }
    @media (max-width: 720px) { .scroll > table { min-width: 620px; } }
    .nowrap { white-space: nowrap; }
    .reach { display: flex; align-items: center; gap: var(--sp-2); }
    progress { width: 120px; height: 8px; accent-color: var(--warning); }
    progress.done { accent-color: var(--success); }
    .lbl { margin: var(--sp-4) 0 5px; font-weight: 550; }
    .active { display: block; margin-top: var(--sp-4); font-size: 13px; }
    .acts { display: flex; gap: var(--sp-2); justify-content: flex-end; }
    .days { display: flex; flex-wrap: wrap; gap: 6px; }
    .days button { min-width: 48px; height: 36px; border: 1px solid var(--border-strong); border-radius: var(--r-md); background: var(--surface); color: inherit; font: inherit; cursor: pointer; }
    .days button[aria-pressed='true'] { border-color: var(--brand-500); background: var(--brand-50); color: var(--brand-600); font-weight: 600; }
    .cust { margin: var(--sp-2) 0; padding-inline-start: var(--sp-5); }
    .cust li { display: flex; align-items: center; gap: var(--sp-2); padding: 2px 0; }
    .cust li span { flex: 1; }
    .x { border: 0; background: none; font-size: 16px; color: var(--text-muted); cursor: pointer; width: 36px; height: 36px; }
    .err { color: var(--danger); }
  `,
})
export class SalesRoutesPage {
  private readonly api = inject(SalesApi);
  private readonly docs = inject(SalesDocsApi);
  private readonly toast = inject(ToastService);
  private readonly ctx = inject(ContextStore);
  private readonly auth = inject(AuthStore);
  protected readonly lookups = inject(LookupApi);
  protected readonly partyLabel = partyLabel;
  protected readonly partyDetail = partyDetail;
  protected readonly weekDays = WEEK_DAYS;
  protected readonly days = daysLabel;
  protected readonly move = moved;
  protected readonly canCreate = this.auth.can('sales.route.create');
  protected readonly canEdit = this.auth.can('sales.route.edit');
  protected readonly canSetTarget = this.auth.can('sales.target.edit');
  protected readonly canSell = this.auth.can('sales.quick_sale.post');
  protected readonly tabs = computed(() => [{ id: 'routes', label: 'Routes' }, ...(this.auth.can('sales.target.view') ? [{ id: 'targets', label: 'Targets' }] : [])]);
  protected readonly custBox = signal<PartyRef | null>(null);
  protected readonly tab = signal<'routes' | 'targets'>('routes');
  protected readonly month = signal(today().slice(0, 7));

  protected readonly routes = signal<SalesRoute[]>([]);
  protected readonly active = computed(() => this.routes().filter((r) => r.is_active));
  /** Routes with a visit on today's weekday (Monday = bit 1). */
  protected readonly todays = computed(() => {
    const day = (new Date(today() + 'T00:00:00Z').getUTCDay() + 6) % 7;
    return this.active().filter((r) => r.days & (1 << day)).length;
  });
  protected readonly shops = computed(() => this.active().reduce((n, r) => n + r.customers, 0));
  protected readonly targets = signal<SalesTarget[]>([]);
  protected readonly error = signal<ProblemDetails | null>(null);
  private readonly staff = signal<{ value: string; label: string }[]>([]);
  private readonly warehouses = signal<Warehouse[]>([]);
  protected readonly staffOptions = computed(() => [{ value: '', label: 'No salesperson' }, ...this.staff()]);
  protected readonly vanOptions = computed(() => [{ value: '', label: 'No van' }, ...this.warehouses().map((w) => ({ value: w.id, label: w.code + ' · ' + w.name }))]);
  protected readonly busy = signal(false);

  protected readonly routeOpen = signal(false);
  protected readonly editing = signal<SalesRoute | null>(null);
  protected readonly fCode = signal('');
  protected readonly fName = signal('');
  protected readonly fPerson = signal('');
  protected readonly fVan = signal('');
  protected readonly fDays = signal(63);
  protected readonly fActive = signal(true);
  protected readonly fError = signal('');

  protected readonly custOpen = signal(false);
  protected readonly custRoute = signal<SalesRoute | null>(null);
  protected readonly custList = signal<RouteCustomer[]>([]);
  protected readonly cError = signal('');

  protected readonly targetOpen = signal(false);
  protected readonly tPerson = signal('');
  protected readonly tMonth = signal('');
  protected readonly tAmount = signal('');
  protected readonly tError = signal('');

  constructor() {
    this.docs.salespeople().subscribe((s) => this.staff.set(s));
    this.lookups
      .warehouses()
      .pipe(catchError(() => of([] as Warehouse[])))
      .subscribe((w) => this.warehouses.set(w));
    effect(() => {
      this.month();
      this.ctx.companyId();
      this.load();
    });
  }

  protected load(): void {
    this.error.set(null);
    this.api.routes().subscribe({ next: (r) => this.routes.set(r), error: (e: unknown) => this.error.set(toProblem(e)) });
    if (this.auth.can('sales.target.view')) {
      this.api.targets(this.month()).subscribe({ next: (t) => this.targets.set(t), error: (e: unknown) => this.error.set(toProblem(e)) });
    }
  }

  protected reached(t: SalesTarget): boolean {
    return dec(t.percent).gte(100);
  }

  protected bar(t: SalesTarget): number {
    return Math.min(100, Number(t.percent) || 0);
  }

  protected startRoute(r: SalesRoute | null): void {
    this.editing.set(r);
    this.fCode.set(r?.code ?? '');
    this.fName.set(r?.name ?? '');
    this.fPerson.set(r?.salesperson_id ?? '');
    this.fVan.set(r?.warehouse_id ?? '');
    this.fDays.set(r?.days ?? 63);
    this.fActive.set(r?.is_active ?? true);
    this.fError.set('');
    this.routeOpen.set(true);
  }

  protected dayOn(i: number): boolean {
    return (this.fDays() & (1 << i)) !== 0;
  }

  protected toggleDay(i: number): void {
    this.fDays.set(this.fDays() ^ (1 << i));
  }

  protected saveRoute(): void {
    const p = routeProblem(this.fCode(), this.fName());
    if (p) return this.fError.set(p);
    this.busy.set(true);
    const body = {
      code: this.fCode().trim(),
      name: this.fName().trim(),
      salesperson_id: this.fPerson() || undefined,
      warehouse_id: this.fVan() || undefined,
      days: this.fDays(),
      is_active: this.fActive(),
    };
    this.api.saveRoute(this.editing()?.id ?? null, body as Partial<SalesRoute> & { code: string; name: string }).subscribe({
      next: (r) => {
        this.busy.set(false);
        this.routeOpen.set(false);
        this.toast.success(`Route ${r.code} saved`);
        this.load();
      },
      error: (e: unknown) => {
        this.busy.set(false);
        const pr = toProblem(e);
        this.fError.set(pr.detail || pr.title);
      },
    });
  }

  protected openCustomers(r: SalesRoute): void {
    this.custRoute.set(r);
    this.custList.set([]);
    this.cError.set('');
    this.custOpen.set(true);
    this.api.routeCustomers(r.id).subscribe({ next: (c) => this.custList.set(c), error: (e: unknown) => this.cError.set(toProblem(e).title) });
  }

  /** Adds the picked customer and empties the search box for the next one. */
  protected addCustomer(p: PartyRef): void {
    this.custBox.set(p);
    setTimeout(() => this.custBox.set(null));
    if (this.custList().some((c) => c.party_id === p.id)) return;
    this.custList.set([...this.custList(), { party_id: p.id, name: p.name, seq: this.custList().length + 1 }]);
  }

  protected removeCustomer(i: number): void {
    this.custList.set(this.custList().filter((_, k) => k !== i));
  }

  protected saveCustomers(): void {
    const r = this.custRoute();
    if (!r) return;
    this.busy.set(true);
    this.api.setRouteCustomers(r.id, this.custList().map((c) => c.party_id)).subscribe({
      next: (c) => {
        this.busy.set(false);
        this.custList.set(c);
        this.custOpen.set(false);
        this.toast.success(`${c.length} customers on ${r.name}`);
        this.load();
      },
      error: (e: unknown) => {
        this.busy.set(false);
        const pr = toProblem(e);
        this.cError.set(pr.detail || pr.title);
      },
    });
  }

  protected startTarget(t: SalesTarget | null): void {
    this.tPerson.set(t?.salesperson_id ?? '');
    this.tMonth.set(this.month());
    this.tAmount.set(t?.target ?? '');
    this.tError.set('');
    this.targetOpen.set(true);
  }

  protected saveTarget(): void {
    if (!this.tPerson()) return this.tError.set('Pick the salesperson.');
    if (!/^\d{4}-\d{2}$/.test(this.tMonth())) return this.tError.set('Pick the month.');
    if (this.tAmount() === '' || dec(this.tAmount()).lt(0)) return this.tError.set('The amount is zero or more.');
    this.busy.set(true);
    this.api.setTarget(this.tPerson(), this.tMonth(), this.tAmount()).subscribe({
      next: () => {
        this.busy.set(false);
        this.targetOpen.set(false);
        this.toast.success('Target saved');
        if (this.tMonth() === this.month()) this.load();
        else this.month.set(this.tMonth());
      },
      error: (e: unknown) => {
        this.busy.set(false);
        const pr = toProblem(e);
        this.tError.set(pr.detail || pr.title);
      },
    });
  }
}
