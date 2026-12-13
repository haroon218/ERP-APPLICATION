import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import { BadgeComponent, ButtonComponent, CardComponent, DialogComponent, ErrorStateComponent, FormFieldComponent, InputComponent, PageHeaderComponent, SelectComponent, SkeletonComponent } from '../../shared/ui';
import { opt } from '../../shared/util/body';
import { formatMoney } from '../../shared/util/decimal';
import { today } from '../../shared/util/load';
import { DueCustomer, DueList, DueRow, REMINDER_CHANNELS, Reminder, SalesDocsApi } from '../sales/orders.api';

/**
 * Sell → Due list: what each customer owes by age (not due, 1–7, 8–30, 31–60, 61–90, over 90 days),
 * their open bills and installments, and the follow-up calls logged against them.
 */
@Component({
  selector: 'erp-due-list-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, RouterLink, MoneyPipe, BadgeComponent, ButtonComponent, CardComponent, DialogComponent, ErrorStateComponent, FormFieldComponent, InputComponent, PageHeaderComponent, SelectComponent, SkeletonComponent],
  template: `
    <erp-page-header title="Due list" subtitle="Who owes what, and for how long">
      <a erp-button routerLink="/credit/receive">Receive Payment</a>
      @if (canFee) {
        <button erp-button type="button" [loading]="feeBusy()" (click)="runFees()">Charge late fees</button>
      }
    </erp-page-header>
    <erp-card [flush]="true">
      <div class="bar">
        <erp-input type="date" [(value)]="asOf" ariaLabel="As of" />
        <label class="chk"><input type="checkbox" [checked]="overdueOnly()" (change)="overdueOnly.set($any($event.target).checked)" /> Overdue only</label>
        @if (data(); as d) {<span class="muted">Total owed <strong>{{ d.total | money }}</strong></span>}
      </div>
      @if (error(); as err) {
        <erp-error-state [problem]="err" (retry)="load()" />
      } @else if (!data()) {
        <erp-skeleton [lines]="5" height="24px" />
      } @else {
        <table class="erp-table" aria-label="Customers by age of debt">
          <thead>
            <tr><th>Customer</th><th class="num">Not due</th><th class="num">1–7</th><th class="num">8–30</th><th class="num">31–60</th><th class="num">61–90</th><th class="num">Over 90</th><th class="num">Total</th><th class="num">Oldest</th></tr>
          </thead>
          <tbody>
            @for (c of data()!.customers ?? []; track c.party_id) {
              <tr class="click" [class.sel]="c.party_id === sel()?.party_id" (click)="select(c)">
                <td>{{ c.party_name }}</td>
                <td class="num">{{ c.not_due | money }}</td>
                <td class="num">{{ c.d1_7 | money }}</td>
                <td class="num">{{ c.d8_30 | money }}</td>
                <td class="num">{{ c.d31_60 | money }}</td>
                <td class="num">{{ c.d61_90 | money }}</td>
                <td class="num">{{ c.d90_plus | money }}</td>
                <td class="num"><strong>{{ c.total | money }}</strong></td>
                <td class="num">
                  @if (c.max_days_overdue > 0) {<erp-badge [tone]="c.max_days_overdue > 30 ? 'danger' : 'warning'">{{ c.max_days_overdue }} days</erp-badge>}
                </td>
              </tr>
            } @empty {
              <tr><td colspan="9" class="muted">Nobody owes anything.</td></tr>
            }
          </tbody>
        </table>
      }
    </erp-card>

    @if (sel(); as c) {
      <erp-card [title]="c.party_name + ': open bills'" [flush]="true">
        <div class="bar">
          <a erp-button [routerLink]="['/credit/customers', c.party_id]">Khata</a>
          @if (canRemind) {<button erp-button variant="primary" type="button" (click)="startRemind(null)">Log a follow-up</button>}
        </div>
        <table class="erp-table" aria-label="Open bills">
          <thead><tr><th>Bill</th><th>Date</th><th>Due</th><th class="num">Amount</th><th class="num">Still owed</th><th>Age</th><th></th></tr></thead>
          <tbody>
            @for (r of rows(); track r.open_item_id) {
              <tr>
                <td>{{ r.doc_no }}@if (r.installment_no) { · part {{ r.installment_no }}}</td>
                <td>{{ r.doc_date | date: 'mediumDate' }}</td>
                <td>{{ r.due_date | date: 'mediumDate' }}</td>
                <td class="num">{{ r.amount | money }}</td>
                <td class="num">{{ r.open_amount | money }}</td>
                <td>@if (r.days_overdue > 0) {<erp-badge [tone]="r.days_overdue > 30 ? 'danger' : 'warning'">{{ r.days_overdue }} days late</erp-badge>} @else {<span class="muted">Not due</span>}</td>
                <td>@if (canRemind) {<button erp-button size="sm" type="button" (click)="startRemind(r)">Follow up</button>}</td>
              </tr>
            }
          </tbody>
        </table>
        @if (reminders().length) {
          <h4 class="sub">Follow-ups</h4>
          <table class="erp-table" aria-label="Follow-ups">
            <thead><tr><th>When</th><th>How</th><th>Note</th><th>Next follow-up</th></tr></thead>
            <tbody>
              @for (m of reminders(); track m.id) {
                <tr><td>{{ m.created_at | date: 'medium' }}</td><td>{{ channel(m.channel) }}</td><td>{{ m.note }}</td><td>{{ m.next_follow_up | date: 'mediumDate' }}</td></tr>
              }
            </tbody>
          </table>
        }
      </erp-card>
    }

    <erp-dialog title="Log a follow-up" [(visible)]="remindOpen">
      <p class="muted">{{ remindFor() }}</p>
      <div class="doc-head">
        <erp-form-field label="How"><erp-select [options]="channels" [(value)]="rChannel" ariaLabel="Channel" /></erp-form-field>
        <erp-form-field label="Next follow-up"><erp-input type="date" [(value)]="rNext" ariaLabel="Next follow-up" /></erp-form-field>
      </div>
      <erp-form-field label="What was said"><erp-input [(value)]="rNote" ariaLabel="Note" /></erp-form-field>
      @if (rError()) {<p class="err" role="alert">{{ rError() }}</p>}
      <div dialog-footer>
        <button erp-button type="button" (click)="remindOpen.set(false)">Go back</button>
        <button erp-button variant="primary" type="button" [loading]="rBusy()" (click)="remind()">Save</button>
      </div>
    </erp-dialog>
  `,
  styles: `
    .bar { display: flex; gap: var(--sp-3); align-items: center; padding: var(--sp-3); flex-wrap: wrap; }
    .chk { font-size: 13px; }
    .click { cursor: pointer; }
    .sel { background: var(--surface-2, #f3f4f6); }
    .sub { margin: var(--sp-3) var(--sp-3) var(--sp-1); font-size: 14px; }
    .err { color: var(--danger); }
  `,
})
export class DueListPage {
  private readonly api = inject(SalesDocsApi);
  private readonly toast = inject(ToastService);
  private readonly ctx = inject(ContextStore);
  private readonly auth = inject(AuthStore);
  protected readonly canRemind = this.auth.can('sales.reminder.create');
  protected readonly canFee = this.auth.can('sales.installment_plan.post');
  protected readonly channels = REMINDER_CHANNELS;

  protected readonly asOf = signal(today());
  protected readonly overdueOnly = signal(false);
  protected readonly data = signal<DueList | null>(null);
  protected readonly error = signal<ProblemDetails | null>(null);
  protected readonly sel = signal<DueCustomer | null>(null);
  protected readonly rows = computed(() => (this.data()?.rows ?? []).filter((r) => r.party_id === this.sel()?.party_id));
  protected readonly reminders = signal<Reminder[]>([]);
  protected readonly feeBusy = signal(false);

  protected readonly remindOpen = signal(false);
  private readonly rRow = signal<DueRow | null>(null);
  protected readonly rChannel = signal('call');
  protected readonly rNote = signal('');
  protected readonly rNext = signal('');
  protected readonly rBusy = signal(false);
  protected readonly rError = signal('');
  protected readonly remindFor = computed(() => {
    const r = this.rRow();
    return r ? `${this.sel()?.party_name}, bill ${r.doc_no}: ${formatMoney(r.open_amount)} owed` : `${this.sel()?.party_name}: ${formatMoney(this.sel()?.total ?? '0')} owed`;
  });

  constructor() {
    effect(() => {
      this.asOf();
      this.overdueOnly();
      this.ctx.companyId();
      this.load();
    });
  }

  protected load(): void {
    this.error.set(null);
    this.api.due(this.asOf(), this.overdueOnly(), null).subscribe({
      next: (d) => {
        this.data.set(d);
        const keep = (d.customers ?? []).find((c) => c.party_id === this.sel()?.party_id) ?? null;
        this.sel.set(keep);
      },
      error: (e: unknown) => this.error.set(toProblem(e)),
    });
  }

  protected select(c: DueCustomer): void {
    this.sel.set(c);
    this.reminders.set([]);
    if (this.auth.can('sales.reminder.view')) this.api.reminders(c.party_id).subscribe({ next: (r) => this.reminders.set(r), error: () => this.reminders.set([]) });
  }

  protected channel(c: string): string {
    return REMINDER_CHANNELS.find((x) => x.value === c)?.label ?? c;
  }

  protected startRemind(r: DueRow | null): void {
    this.rRow.set(r);
    this.rChannel.set('call');
    this.rNote.set('');
    this.rNext.set('');
    this.rError.set('');
    this.remindOpen.set(true);
  }

  protected remind(): void {
    const c = this.sel();
    if (!c) return;
    this.rBusy.set(true);
    this.api.remind({ party_id: c.party_id, open_item_id: this.rRow()?.open_item_id, channel: this.rChannel(), note: opt(this.rNote()), next_follow_up: opt(this.rNext()) }).subscribe({
      next: () => {
        this.rBusy.set(false);
        this.remindOpen.set(false);
        this.toast.success('Follow-up saved');
        this.select(c);
      },
      error: (e: unknown) => {
        this.rBusy.set(false);
        const p = toProblem(e);
        this.rError.set(p.detail || p.title);
      },
    });
  }

  protected runFees(): void {
    this.feeBusy.set(true);
    this.api.runLateFees(this.asOf()).subscribe({
      next: (r) => {
        this.feeBusy.set(false);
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
