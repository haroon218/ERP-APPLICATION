import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ToastService } from '../../core/notify/toast.service';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import { DayPipe, MoneyPipe } from '../../shared/pipes/format.pipes';
import {
  BadgeComponent,
  ButtonComponent,
  CardComponent,
  EmptyStateComponent,
  ErrorStateComponent,
  FactsComponent,
  PageHeaderComponent,
  SkeletonComponent,
  TabItem,
  TabsComponent,
} from '../../shared/ui';
import { dec, formatMoney, sum, toFixed } from '../../shared/util/decimal';
import { dateOnly } from '../../shared/util/dates';
import { loadState, today } from '../../shared/util/load';
import { submitState } from '../../shared/util/submit';
import { daysOverdue } from '../../shared/util/allocation';
import { CreditApi, CreditSummary } from '../credit/credit.api';
import { FollowUpsComponent } from '../credit/follow-ups.card';
import { LoansCardComponent } from '../credit/loans.card';
import { WriteOffPanelComponent } from '../credit/write-off.panel';
import { LedgerSide, PartiesApi, Party, PartyAddress, PartyContact, PartyKind, PartyOpenItem } from './parties.api';
import { PartyLedgerComponent, docLink } from './party-ledger.card';
import { ltr } from '../../shared/util/bidi';
import { PartyPeopleComponent } from './party-people.card';

/** Sums of a list of open items: bills still open, the late part, and advances or credit notes. */
export function openTotals(items: Pick<PartyOpenItem, 'open_amount' | 'due_date'>[], on: string): { bills: string; overdue: string; credits: string } {
  const bills = items.filter((i) => dec(i.open_amount).gt(0));
  return {
    bills: toFixed(sum(bills.map((i) => i.open_amount)), 2),
    overdue: toFixed(sum(bills.filter((i) => dateOnly(i.due_date) < on).map((i) => i.open_amount)), 2),
    credits: toFixed(sum(items.filter((i) => dec(i.open_amount).lt(0)).map((i) => i.open_amount)).abs(), 2),
  };
}

/** A customer's or vendor's account: what is owed, unpaid bills, statement, loans, follow-ups and contacts. */
@Component({
  selector: 'erp-party-account-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    DayPipe,
    MoneyPipe,
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    EmptyStateComponent,
    ErrorStateComponent,
    FactsComponent,
    PageHeaderComponent,
    SkeletonComponent,
    TabsComponent,
    FollowUpsComponent,
    LoansCardComponent,
    WriteOffPanelComponent,
    PartyLedgerComponent,
    PartyPeopleComponent,
  ],
  template: `
    <erp-page-header [title]="party.data()?.name ?? (isCustomer() ? 'Customer account' : 'Vendor account')" [subtitle]="subtitle()" [back]="isCustomer() ? '/parties/customers' : '/parties/vendors'" [backLabel]="isCustomer() ? 'Customers' : 'Vendors'">
      @if (archived()) {
        <erp-badge header-badge tone="warning">Archived</erp-badge>
      } @else if (party.data(); as p) {
        @if (otherSide()) {
          <a header-badge class="other" [routerLink]="isCustomer() ? ['/parties/vendors', p.id, 'account'] : ['/credit/customers', p.id]">{{ isCustomer() ? 'Also a vendor' : 'Also a customer' }}</a>
        }
        <a erp-button [routerLink]="['/parties', isCustomer() ? 'customers' : 'vendors', id()]">{{ canEdit() ? 'Edit' : 'Details' }} <kbd>F2</kbd></a>
        @if (isCustomer()) {
          @if (canWriteOff() && positive(totals().bills)) {
            <button erp-button type="button" (click)="writeOff.set(true)">Write off</button>
          }
          @if (can('sales.quick_sale.post')) {
            <a erp-button routerLink="/sales/quick" [queryParams]="{ customer_id: id() }">New sale</a>
          }
          @if (can('acct.receipt.post')) {
            <a erp-button variant="primary" routerLink="/credit/receive" [queryParams]="{ party_id: id() }">Receive payment <kbd>Alt N</kbd></a>
          }
        } @else if (can('acct.payment.create')) {
          <a erp-button variant="primary" routerLink="/purchase/pay" [queryParams]="{ vendor_id: id() }">Pay vendor <kbd>Alt N</kbd></a>
        }
      }
    </erp-page-header>

    @if (party.error(); as err) {
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (archived()) {
      <erp-card>
        <erp-empty-state [title]="party.data()!.name + ' is archived'" message="It is hidden from lists and pickers. Restore it to use it again.">
          @if (can('core.party.delete')) {
            <button erp-button variant="primary" type="button" [loading]="restoring.saving()" (click)="restore()">Restore</button>
          }
        </erp-empty-state>
      </erp-card>
    } @else {
      @if (openError(); as err) {
        <erp-error-state [problem]="err" (retry)="load()" />
      } @else if (!ready()) {
        <erp-card><erp-skeleton [lines]="2" height="28px" /></erp-card>
      } @else {
        <div class="kpis">
          <div><b>{{ balance() | money }}</b><span>{{ isCustomer() ? 'Owes now' : 'You owe now' }}</span></div>
          <div [class.bad]="positive(totals().overdue)"><b>{{ totals().overdue | money }}</b><span>Overdue</span></div>
          @if (isCustomer() && hasLimit()) {
            <div [class.warn]="!positive(credit.data()!.available_credit)"><b>{{ credit.data()!.available_credit | money }}</b><span>Can still buy on credit, of {{ credit.data()!.credit_limit | money }}</span></div>
          }
          @if (positive(totals().credits)) {
            <div class="good"><b>{{ totals().credits | money }}</b><span>{{ isCustomer() ? 'Advance and credit notes' : 'Advance paid' }}</span></div>
          }
          @if (isCustomer() && positive(credit.data()!.loan_balance)) {
            <div><b>{{ credit.data()!.loan_balance | money }}</b><span>Cash lent, still out</span></div>
          }
          <div><b>{{ days() }}</b><span>Days to pay</span></div>
        </div>
      }

      <erp-tabs class="tabs" [tabs]="tabs()" [active]="active()" (activeChange)="shown.set($event)" />
      @switch (active()) {
        @case ('bills') {
          <div class="two">
            <erp-card [title]="isCustomer() ? 'Unpaid invoices' : 'Unpaid bills'" [flush]="true">
              @if (isCustomer() && can('sales.invoice.view')) {
                <a card-actions routerLink="/sales/invoices" [queryParams]="{ customer_id: id() }">All invoices</a>
              }
              @if (!ready()) {
                <div class="pad"><erp-skeleton [lines]="4" height="22px" /></div>
              } @else if (!open().length) {
                <erp-empty-state title="Nothing is open" [message]="isCustomer() ? 'Every invoice of this customer is paid.' : 'Every bill of this vendor is paid.'" />
              } @else {
                <div class="scroll">
                  <table class="erp-table" aria-label="Unpaid">
                    <thead>
                      <tr><th>Document</th><th>Date</th><th>Due</th><th class="num">Amount</th><th class="num">Still open</th>@if (canRemind()) {<th></th>}</tr>
                    </thead>
                    <tbody>
                      @for (o of open(); track o.id) {
                        <tr>
                          <td class="nw">
                            @if (link(o); as to) {<a [routerLink]="to">{{ o.doc_no }}</a>} @else {{{ o.doc_no }}}
                            @if (o.installment_no) {<span class="muted"> · part {{ o.installment_no }}</span>}
                            @if (isCredit(o)) {<erp-badge tone="success">Advance or credit</erp-badge>}
                          </td>
                          <td class="nw">{{ o.doc_date | day }}</td>
                          <td class="nw">
                            {{ o.due_date | day }}
                            @if (!isCredit(o) && late(o) > 0) {<erp-badge tone="danger">{{ late(o) }} {{ late(o) === 1 ? 'day' : 'days' }} late</erp-badge>}
                          </td>
                          <td class="num">{{ o.amount | money }}</td>
                          <td class="num strong">{{ o.open_amount | money }}</td>
                          @if (canRemind()) {
                            <td class="num">@if (!isCredit(o)) {<button erp-button size="sm" variant="ghost" type="button" (click)="followUp(o)">Follow up</button>}</td>
                          }
                        </tr>
                      }
                    </tbody>
                  </table>
                </div>
              }
            </erp-card>
            <div class="doc-stack">
              <erp-card title="Terms and contact"><erp-facts [facts]="facts()" /></erp-card>
              @if (isCustomer() && (canRemind() || can('sales.reminder.view'))) {
                <erp-follow-ups [partyId]="id()" [name]="party.data()?.name ?? ''" />
              }
            </div>
          </div>
        }
        @case ('statement') {
          <erp-card [flush]="true"><erp-party-ledger [partyId]="id()" [sides]="sides()" [(side)]="side" [refresh]="posted()" /></erp-card>
        }
        @case ('loans') {
          <erp-card title="Cash lent" [flush]="true">
            @if (can('sales.loan.post')) {<a card-actions erp-button size="sm" routerLink="/credit/lend" [queryParams]="{ party_id: id() }">Lend cash</a>}
            <erp-loans-card [partyId]="id()" [items]="credit.data()?.loan_items ?? []" />
          </erp-card>
        }
        @case ('people') {
          <erp-party-people [partyId]="id()" [canEdit]="canEdit()" [(contacts)]="contacts" [(addresses)]="addresses" />
        }
      }

      @if (isCustomer()) {
        <erp-write-off-panel [(visible)]="writeOff" [customerId]="id()" [name]="party.data()?.name ?? ''" [items]="credit.data()?.open_items ?? []" (saved)="afterPost()" />
      }
    }
  `,
  styles: `
    .tabs {
      display: block;
      margin-bottom: var(--sp-4);
    }
    .two {
      display: grid;
      grid-template-columns: minmax(0, 1fr) 340px;
      gap: var(--sp-4);
      align-items: start;
    }
    @media (max-width: 1200px) {
      .two {
        grid-template-columns: minmax(0, 1fr);
      }
    }
    .scroll {
      overflow-x: auto;
    }
    @media (max-width: 720px) { .scroll > table { min-width: 620px; } }
    .pad {
      padding: var(--sp-4);
    }
    .nw {
      white-space: nowrap;
    }
    .strong {
      font-weight: 600;
    }
    a {
      color: var(--brand-500);
      font-weight: 550;
    }
    a[erp-button] {
      color: inherit;
    }
    a[erp-button].primary {
      color: var(--on-brand);
    }
    .other {
      font-size: 13px;
      letter-spacing: 0;
    }
  `,
})
export class PartyAccountPage {
  private readonly api = inject(PartiesApi);
  private readonly creditApi = inject(CreditApi);
  private readonly auth = inject(AuthStore);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);

  readonly id = input.required<string>();
  readonly kind = input<PartyKind>('customer');
  /** Tab to open first, e.g. from the list of cash lent. */
  readonly tab = input<string | undefined>();

  protected readonly isCustomer = computed(() => this.kind() === 'customer');
  protected readonly party = loadState<Party>();
  /** Customer side: balance, limit, advances, unpaid invoices and loan installments. */
  protected readonly credit = loadState<CreditSummary>();
  /** Vendor side: unpaid bills. */
  protected readonly payable = loadState<PartyOpenItem[]>();

  protected readonly contacts = signal<PartyContact[]>([]);
  protected readonly addresses = signal<PartyAddress[]>([]);
  protected readonly side = signal<LedgerSide>('ar');
  protected readonly shown = signal('');
  protected readonly writeOff = signal(false);
  protected readonly posted = signal(0);
  protected readonly restoring = submitState();
  private readonly follow = viewChild(FollowUpsComponent);

  protected readonly archived = computed(() => !!this.party.data()?.deleted_at);
  protected readonly otherSide = computed(() => !!(this.isCustomer() ? this.party.data()?.is_vendor : this.party.data()?.is_customer));
  protected readonly ready = computed(() => !!(this.isCustomer() ? this.credit.data() : this.payable.data()));
  protected readonly openError = computed(() => (this.isCustomer() ? this.credit.error() : this.payable.error()));
  protected readonly open = computed(() => {
    const items: (Pick<PartyOpenItem, 'id' | 'doc_no' | 'doc_date' | 'due_date' | 'amount' | 'open_amount'> & { source_type?: string; source_id?: string; installment_no?: number })[] = this.isCustomer()
      ? (this.credit.data()?.open_items ?? [])
      : (this.payable.data() ?? []);
    return [...items].sort((a, b) => a.due_date.localeCompare(b.due_date) || a.doc_no.localeCompare(b.doc_no));
  });
  protected readonly totals = computed(() => openTotals(this.open(), today()));
  protected readonly balance = computed(() => (this.isCustomer() ? (this.credit.data()?.balance ?? '0') : toFixed(dec(this.totals().bills).minus(dec(this.totals().credits)), 2)));
  protected readonly hasLimit = computed(() => dec(this.credit.data()?.credit_limit).gt(0));
  protected readonly days = computed(() => (this.isCustomer() ? this.party.data()?.customer?.credit_days : this.party.data()?.vendor?.credit_days) ?? 0);

  protected readonly canEdit = computed(() => this.auth.can('core.party.edit'));
  protected readonly canRemind = computed(() => this.isCustomer() && this.auth.can('sales.reminder.create'));
  protected readonly canWriteOff = computed(() => this.auth.can('sales.bad_debt.write_off'));

  protected readonly subtitle = computed(() => {
    const p = this.party.data();
    return p ? [p.code, ltr(p.phone), p.email].filter(Boolean).join(' · ') : '';
  });
  protected readonly tabs = computed<TabItem[]>(() => [
    { id: 'bills', label: this.isCustomer() ? 'Unpaid invoices' : 'Unpaid bills' },
    { id: 'statement', label: 'Statement' },
    ...(this.isCustomer() && this.auth.can('sales.loan.view') ? [{ id: 'loans', label: 'Cash lent' }] : []),
    { id: 'people', label: 'Contacts and addresses' },
  ]);
  protected readonly active = computed(() => {
    const want = this.shown() || this.tab() || 'bills';
    return this.tabs().some((t) => t.id === want) ? want : 'bills';
  });
  protected readonly sides = computed<LedgerSide[]>(() => {
    const p = this.party.data();
    const out: LedgerSide[] = this.isCustomer() ? ['ar'] : ['ap'];
    if (this.isCustomer() && this.auth.can('sales.loan.view')) out.push('loan');
    if (p?.is_customer && p.is_vendor) out.push(this.isCustomer() ? 'ap' : 'ar');
    return out;
  });
  protected readonly facts = computed<[string, string][]>(() => {
    const p = this.party.data();
    if (!p) return [];
    const limit = p.customer?.credit_limit;
    const main = this.addresses().find((a) => a.is_default) ?? this.addresses()[0];
    const out: [string, string][] = [
      ['Phone', ltr(p.phone)],
      ['Email', p.email ?? ''],
      ['Tax number', p.tax_id ?? ''],
      ['City', main?.city ?? ''],
    ];
    if (this.isCustomer()) {
      out.unshift(['Credit limit', dec(limit).gt(0) ? formatMoney(limit) : 'No limit'], ['Over the limit', { block: 'Sale is blocked', hold: 'Orders wait' }[p.customer?.credit_policy ?? ''] ?? 'Warns the seller']);
    } else {
      out.unshift(['Lead time', p.vendor?.lead_time_days ? `${p.vendor.lead_time_days} days` : '']);
    }
    return out;
  });

  constructor() {
    effect(() => {
      this.id();
      this.kind();
      untracked(() => {
        this.side.set(this.isCustomer() ? 'ar' : 'ap');
        this.shown.set('');
        this.load();
      });
    });
    inject(ShortcutService).registerFor(inject(DestroyRef), [
      {
        combo: 'alt+n',
        description: 'Receive or pay',
        handler: () =>
          void (this.isCustomer()
            ? this.router.navigate(['/credit/receive'], { queryParams: { party_id: this.id() } })
            : this.router.navigate(['/purchase/pay'], { queryParams: { vendor_id: this.id() } })),
      },
      { combo: 'f2', description: 'Edit', handler: () => void this.router.navigate(['/parties', this.isCustomer() ? 'customers' : 'vendors', this.id()]) },
    ]);
  }

  protected load(): void {
    this.party.run(this.api.get(this.id()), (p) => {
      this.contacts.set(p.contacts ?? []);
      this.addresses.set(p.addresses ?? []);
      if (!p.deleted_at) this.loadOpen();
    });
  }

  private loadOpen(): void {
    if (this.isCustomer()) this.credit.run(this.creditApi.summary(this.id()));
    else this.payable.run(this.api.openItems(this.id(), 'ap'));
  }

  /** After a write-off: new balance, open bills and statement. */
  protected afterPost(): void {
    this.loadOpen();
    this.posted.update((n) => n + 1);
  }

  protected can(permission: string): boolean {
    return this.auth.can(permission);
  }

  protected positive(v: string): boolean {
    return dec(v).gt(0);
  }

  protected isCredit(o: { open_amount: string }): boolean {
    return dec(o.open_amount).lt(0);
  }

  protected late(o: { due_date: string }): number {
    return daysOverdue(o.due_date, today());
  }

  protected link(o: { source_type?: string; source_id?: string }): string[] | null {
    return o.source_type && o.source_id ? docLink(o.source_type, o.source_id) : null;
  }

  protected followUp(o: { id: string; doc_no: string; open_amount: string }): void {
    this.follow()?.start({ open_item_id: o.id, doc_no: o.doc_no, open_amount: o.open_amount });
  }

  protected restore(): void {
    this.restoring.run(
      () => this.api.restore(this.id()),
      () => {
        this.toast.success(`${this.party.data()?.name} is back in use`);
        this.load();
      },
      (p) => {
        this.toast.error('Could not restore', p.detail || p.title);
        return true;
      },
    );
  }
}
