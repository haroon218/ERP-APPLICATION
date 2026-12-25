import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { DayPipe, MoneyPipe } from '../../shared/pipes/format.pipes';
import { BadgeComponent, ButtonComponent, CardComponent, DialogComponent, InputComponent, PageHeaderComponent } from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { dec, formatMoney, sum, toFixed } from '../../shared/util/decimal';
import { today } from '../../shared/util/load';
import { DueCustomer, DueList, SalesDocsApi } from '../sales/orders.api';
import { FollowUpsComponent } from './follow-ups.card';

type AgeField = 'not_due' | 'd1_7' | 'd8_30' | 'd31_60' | 'd61_90' | 'd90_plus';
const AGES: { field: AgeField; label: string }[] = [
  { field: 'not_due', label: 'Not due' },
  { field: 'd1_7', label: '1–7 days' },
  { field: 'd8_30', label: '8–30 days' },
  { field: 'd31_60', label: '31–60 days' },
  { field: 'd61_90', label: '61–90 days' },
  { field: 'd90_plus', label: 'Over 90 days' },
];

/** What all customers owe, by age, for the strip above the list. */
export function dueTotals(list: DueCustomer[]): { overdue: string; late: number; ages: { label: string; amount: string }[] } {
  const add = (f: AgeField | 'overdue') => toFixed(sum(list.map((c) => c[f])), 2);
  return { overdue: add('overdue'), late: list.filter((c) => dec(c.overdue).gt(0)).length, ages: AGES.map((a) => ({ label: a.label, amount: add(a.field) })) };
}

/**
 * Sell → Due list: what each customer owes by age, worst first in the eye. A row opens the customer's
 * unpaid bills and installments with the follow-up calls logged against them.
 */
@Component({
  selector: 'erp-due-list-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, DayPipe, MoneyPipe, BadgeComponent, ButtonComponent, CardComponent, DialogComponent, InputComponent, PageHeaderComponent, DataGridComponent, FollowUpsComponent],
  template: `
    <erp-page-header title="Due list" subtitle="Who owes what, and for how long">
      @if (canFee) {
        <button erp-button type="button" (click)="feeOpen.set(true)">Charge late fees</button>
      }
      @if (canReceive) {
        <a erp-button variant="primary" routerLink="/credit/receive">Receive payment</a>
      }
    </erp-page-header>
    @if (data(); as d) {
      <div class="kpis">
        <div><b>{{ d.total | money }}</b><span>Customers owe you</span></div>
        <div [class.bad]="totals().late > 0"><b>{{ totals().overdue | money }}</b><span>Overdue</span></div>
        <div><b>{{ totals().late }} <small>of {{ (d.customers ?? []).length }}</small></b><span>Customers late</span></div>
      </div>
    }
    <erp-card [flush]="true">
      <div class="toolbar">
        <erp-input class="search" type="search" [(value)]="query" placeholder="Search a customer" ariaLabel="Search" />
        <label class="as-of"><span>As of</span><erp-input type="date" [(value)]="asOf" ariaLabel="As of" /></label>
        <div class="end seg" role="group" aria-label="Show">
          <button type="button" [attr.aria-pressed]="!overdueOnly()" (click)="overdueOnly.set(false)">All</button>
          <button type="button" [attr.aria-pressed]="overdueOnly()" (click)="overdueOnly.set(true)">Overdue only</button>
        </div>
      </div>
      <erp-data-grid
        [columns]="columns"
        [rows]="customers()"
        [loading]="loading()"
        [error]="error()"
        dataKey="party_id"
        scrollHeight="calc(100vh - 380px)"
        emptyTitle="Nobody owes anything"
        emptyMessage="Unpaid invoices and installments appear here with their age."
        (retry)="load()"
        (rowClick)="select($event)"
      />
    </erp-card>

    <erp-dialog [title]="sel()?.party_name ?? ''" [side]="true" width="620px" [(visible)]="open">
      @if (sel(); as c) {
        <div class="doc-stack">
          <div class="kpis">
            <div><b>{{ c.total | money }}</b><span>Owes</span></div>
            <div [class.bad]="c.max_days_overdue > 0"><b>{{ c.overdue | money }}</b><span>Overdue</span></div>
            <div><b>{{ c.max_days_overdue }}</b><span>Days late, oldest</span></div>
          </div>
          <erp-card title="Unpaid bills" [flush]="true">
            <ul class="rows">
              @for (r of rows(); track r.open_item_id) {
                <li>
                  <div class="grow">
                    <strong>
                      @if (r.source_type === 'sales.invoice') {<a [routerLink]="['/sales/invoices', r.source_id]">{{ r.doc_no }}</a>} @else {{{ r.doc_no }}}@if (r.installment_no) { · part {{ r.installment_no }}}
                    </strong>
                    <div class="muted">
                      Due {{ r.due_date | day }}
                      @if (r.days_overdue > 0) {<erp-badge [tone]="r.days_overdue > 30 ? 'danger' : 'warning'">{{ r.days_overdue }} {{ r.days_overdue === 1 ? 'day' : 'days' }} late</erp-badge>}
                    </div>
                  </div>
                  <span class="num"><strong>{{ r.open_amount | money }}</strong></span>
                  @if (canRemind) {<button erp-button size="sm" variant="ghost" type="button" (click)="follow()?.start(r)">Follow up</button>}
                </li>
              }
            </ul>
          </erp-card>
          @if (canRemind || canSeeReminders) {
            <erp-follow-ups [partyId]="c.party_id" [name]="c.party_name" />
          }
        </div>
      }
      <div dialog-footer class="foot">
        <a erp-button [routerLink]="['/credit/customers', sel()?.party_id]">Open account</a>
        @if (canReceive) {
          <a erp-button variant="primary" routerLink="/credit/receive" [queryParams]="{ party_id: sel()?.party_id }">Receive payment</a>
        }
      </div>
    </erp-dialog>

    <erp-dialog title="Charge late fees?" [(visible)]="feeOpen">
      <p>Every installment late on {{ asOf() }} is charged the late fee of its plan, once. The fee is added to what the customer owes.</p>
      <div dialog-footer class="foot">
        <button erp-button type="button" (click)="feeOpen.set(false)">Go back</button>
        <button erp-button variant="primary" type="button" [loading]="feeBusy()" (click)="runFees()">Charge late fees</button>
      </div>
    </erp-dialog>
  `,
  styles: `
    .as-of {
      display: flex;
      align-items: center;
      gap: var(--sp-2);
      font-size: 13px;
      color: var(--text-muted);
    }
    .grow {
      flex: 1;
      min-width: 0;
    }
    a:not([erp-button]) {
      color: var(--brand-500);
    }
    .foot {
      display: flex;
      justify-content: flex-end;
      gap: var(--sp-2);
    }
  `,
})
export class DueListPage {
  private readonly api = inject(SalesDocsApi);
  private readonly toast = inject(ToastService);
  private readonly ctx = inject(ContextStore);
  private readonly auth = inject(AuthStore);
  protected readonly canRemind = this.auth.can('sales.reminder.create');
  protected readonly canSeeReminders = this.auth.can('sales.reminder.view');
  protected readonly canFee = this.auth.can('sales.installment_plan.post');
  protected readonly canReceive = this.auth.can('acct.receipt.post');

  protected readonly asOf = signal(today());
  protected readonly overdueOnly = signal(false);
  protected readonly query = signal('');
  protected readonly data = signal<DueList | null>(null);
  protected readonly loading = signal(false);
  protected readonly error = signal<ProblemDetails | null>(null);
  protected readonly open = signal(false);
  protected readonly sel = signal<DueCustomer | null>(null);
  protected readonly feeOpen = signal(false);
  protected readonly feeBusy = signal(false);
  protected readonly follow = viewChild(FollowUpsComponent);

  protected readonly totals = computed(() => dueTotals(this.data()?.customers ?? []));
  protected readonly customers = computed(() => {
    const q = this.query().trim().toLowerCase();
    return (this.data()?.customers ?? []).filter((c) => !q || c.party_name.toLowerCase().includes(q));
  });
  protected readonly rows = computed(() => (this.data()?.rows ?? []).filter((r) => r.party_id === this.sel()?.party_id));

  protected readonly columns: GridColumn<DueCustomer>[] = [
    { field: 'party_name', header: 'Customer' },
    ...AGES.map((a): GridColumn<DueCustomer> => ({ field: a.field, header: a.label, type: 'money', width: '120px', format: (r) => (dec(r[a.field]).eq(0) ? '' : formatMoney(r[a.field])) })),
    { field: 'total', header: 'Owes', type: 'money', width: '130px' },
    {
      field: 'max_days_overdue',
      header: 'Oldest',
      type: 'badge',
      width: '120px',
      format: (r) => (r.max_days_overdue > 0 ? `${r.max_days_overdue} ${r.max_days_overdue === 1 ? 'day' : 'days'} late` : ''),
      tone: (r) => (r.max_days_overdue > 30 ? 'danger' : 'warning'),
    },
  ];

  constructor() {
    effect(() => {
      this.asOf();
      this.overdueOnly();
      this.ctx.companyId();
      this.load();
    });
  }

  protected load(): void {
    if (!this.asOf()) return;
    this.error.set(null);
    this.loading.set(true);
    this.api.due(this.asOf(), this.overdueOnly(), null).subscribe({
      next: (d) => {
        this.data.set(d);
        this.loading.set(false);
        const id = this.sel()?.party_id;
        if (id) this.sel.set((d.customers ?? []).find((c) => c.party_id === id) ?? null);
      },
      error: (e: unknown) => {
        this.error.set(toProblem(e));
        this.loading.set(false);
      },
    });
  }

  protected select(c: DueCustomer): void {
    this.sel.set(c);
    this.open.set(true);
  }

  protected runFees(): void {
    this.feeBusy.set(true);
    this.api.runLateFees(this.asOf()).subscribe({
      next: (r) => {
        this.feeBusy.set(false);
        this.feeOpen.set(false);
        this.toast.success(r.length ? `Late fee charged on ${r.length} installment${r.length === 1 ? '' : 's'}` : 'No late installments to charge');
        this.load();
      },
      error: (e: unknown) => {
        this.feeBusy.set(false);
        this.toast.error('Late fees not charged', toProblem(e).detail);
      },
    });
  }
}
