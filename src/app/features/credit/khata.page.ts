import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import { PartyRef } from '../../shared/data/lookup.api';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import {
  BadgeComponent,
  ButtonComponent,
  CardComponent,
  ErrorStateComponent,
  FormFieldComponent,
  InputComponent,
  PageHeaderComponent,
  SkeletonComponent,
} from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { OpenItem, daysOverdue, sortOldestFirst } from '../../shared/util/allocation';
import { dec } from '../../shared/util/decimal';
import { listState, loadState, today } from '../../shared/util/load';
import { CreditApi, CreditSummary, LedgerRow } from './credit.api';

/** Customer khata: what they owe, which bills are open, and every entry with a running balance. */
@Component({
  selector: 'erp-khata-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    MoneyPipe,
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    ErrorStateComponent,
    FormFieldComponent,
    InputComponent,
    PageHeaderComponent,
    SkeletonComponent,
    DataGridComponent,
  ],
  template: `
    <erp-page-header [title]="party.data()?.name ?? 'Customer khata'" [subtitle]="party.data()?.phone ?? ''">
      <a erp-button routerLink="/parties/customers">All customers</a>
      <a erp-button [routerLink]="['/parties/customers', id()]">Edit <kbd>F2</kbd></a>
      <a erp-button variant="primary" routerLink="/credit/receive" [queryParams]="{ party_id: id() }">Receive payment <kbd>Alt N</kbd></a>
    </erp-page-header>

    <div class="doc-stack">
      @if (summary.error(); as err) {
        <erp-error-state [problem]="err" (retry)="loadTop()" />
      } @else if (summary.loading() || !summary.data()) {
        <erp-card><erp-skeleton [lines]="2" height="28px" /></erp-card>
      } @else {
        @let s = summary.data()!;
        <div class="tiles">
          <div class="tile"><span>Owes now</span><strong>{{ s.balance | money }}</strong></div>
          <div class="tile" [class.bad]="isOverdue()"><span>Overdue</span><strong>{{ s.overdue_amount | money }}</strong></div>
          <div class="tile"><span>Credit limit</span><strong>{{ hasLimit() ? (s.credit_limit | money) : 'No limit' }}</strong></div>
          <div class="tile"><span>Days to pay</span><strong>{{ s.credit_days }}</strong></div>
          @if (s.on_hold) {
            <div class="tile bad"><span>Status</span><strong>On hold</strong></div>
          }
        </div>
      }

      @if (openItems.data()?.length) {
        <erp-card title="Unpaid bills" [flush]="true">
          <table class="erp-table">
            <thead>
              <tr><th>Bill</th><th>Date</th><th>Due</th><th class="num">Bill amount</th><th class="num">Still open</th></tr>
            </thead>
            <tbody>
              @for (o of sortedOpen(); track o.id) {
                <tr>
                  <td>{{ o.doc_no }}</td>
                  <td>{{ o.doc_date }}</td>
                  <td>
                    {{ o.due_date }}
                    @if (late(o) > 0) {
                      <erp-badge tone="danger">{{ late(o) }} days late</erp-badge>
                    }
                  </td>
                  <td class="num">{{ o.amount | money }}</td>
                  <td class="num">{{ o.open_amount | money }}</td>
                </tr>
              }
            </tbody>
          </table>
        </erp-card>
      }

      <erp-card title="All entries" [flush]="true">
        <div class="bar">
          <erp-form-field label="From"><erp-input type="date" [(value)]="from" ariaLabel="From date" /></erp-form-field>
          <erp-form-field label="To"><erp-input type="date" [(value)]="to" ariaLabel="To date" /></erp-form-field>
        </div>
        <erp-data-grid
          [columns]="columns"
          [rows]="ledger.rows()"
          [loading]="ledger.loading()"
          [error]="ledger.error()"
          [hasMore]="ledger.hasMore()"
          scrollHeight="480px"
          emptyTitle="No entries in this period"
          emptyMessage="Sales on credit and payments appear here."
          (loadMore)="ledger.more()"
          (retry)="ledger.reload()"
        />
      </erp-card>
    </div>
  `,
  styles: `
    .tiles {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
      gap: var(--sp-3);
    }
    .tile {
      display: grid;
      gap: 2px;
      padding: var(--sp-4);
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--r-lg);
    }
    .tile span {
      color: var(--text-muted);
      font-size: 13px;
    }
    .tile strong {
      font-size: 20px;
      font-variant-numeric: tabular-nums;
    }
    .tile.bad strong {
      color: var(--danger);
    }
    .bar {
      display: flex;
      flex-wrap: wrap;
      gap: var(--sp-4);
      padding: var(--sp-3);
    }
  `,
})
export class KhataPage {
  private readonly api = inject(CreditApi);
  private readonly router = inject(Router);

  readonly id = input.required<string>();

  protected readonly party = loadState<PartyRef>();
  protected readonly summary = loadState<CreditSummary>();
  protected readonly openItems = loadState<OpenItem[]>();
  protected readonly from = signal(`${today().slice(0, 4)}-01-01`);
  protected readonly to = signal(today());
  protected readonly ledger = listState<LedgerRow>((cursor) => this.api.ledger(this.id(), this.from(), this.to(), cursor));

  protected readonly sortedOpen = computed(() => sortOldestFirst(this.openItems.data() ?? []));
  protected readonly hasLimit = computed(() => dec(this.summary.data()?.credit_limit).gt(0));
  protected readonly isOverdue = computed(() => dec(this.summary.data()?.overdue_amount).gt(0));

  protected readonly columns: GridColumn<LedgerRow>[] = [
    { field: 'date', header: 'Date', type: 'date', width: '120px' },
    { field: 'doc_no', header: 'Document', width: '160px' },
    { field: 'description', header: 'What' },
    { field: 'debit', header: 'Sold on credit', type: 'money', format: (r) => (dec(r.debit).eq(0) ? '' : r.debit) },
    { field: 'credit', header: 'Paid', type: 'money', format: (r) => (dec(r.credit).eq(0) ? '' : r.credit) },
    { field: 'balance', header: 'Balance', type: 'money' },
  ];

  constructor() {
    effect(() => {
      this.id();
      this.loadTop();
    });
    effect(() => {
      this.id();
      this.from();
      this.to();
      this.ledger.reload();
    });
    inject(ShortcutService).registerFor(inject(DestroyRef), [
      { combo: 'alt+n', description: 'Receive payment', handler: () => void this.router.navigate(['/credit/receive'], { queryParams: { party_id: this.id() } }) },
      { combo: 'f2', description: 'Edit customer', handler: () => void this.router.navigate(['/parties/customers', this.id()]) },
    ]);
  }

  protected loadTop(): void {
    const id = this.id();
    this.party.run(this.api.party(id));
    this.summary.run(this.api.summary(id));
    this.openItems.run(this.api.openItems(id));
  }

  protected late(o: OpenItem): number {
    return daysOverdue(o.due_date, today());
  }
}
