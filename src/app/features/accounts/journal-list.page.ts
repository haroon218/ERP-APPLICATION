import { ChangeDetectionStrategy, Component, effect, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ButtonComponent, CardComponent, InputComponent, PageHeaderComponent, SelectComponent } from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { listState, today } from '../../shared/util/load';
import { JournalSummary, LedgerApi, journalSource } from './ledger.api';

/** Accounts → Journal entries: every journal the books hold, the ones documents posted and the ones typed by hand. */
@Component({
  selector: 'erp-journal-list-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, ButtonComponent, CardComponent, InputComponent, PageHeaderComponent, SelectComponent, DataGridComponent],
  template: `
    <erp-page-header title="Journal entries" subtitle="Every posting in the books: from documents and by hand">
      @if (canPost) {
        <a erp-button routerLink="/accounts/opening-balances">Opening balances</a>
        <a erp-button variant="primary" routerLink="/accounts/journals/new">New journal entry</a>
      }
    </erp-page-header>
    <erp-card [flush]="true">
      <div class="bar">
        <erp-select [options]="kinds" [value]="kind()" (valueChange)="kind.set($event)" [clearable]="true" placeholder="All journals" ariaLabel="Kind of journal" />
        <erp-input type="date" [(value)]="from" ariaLabel="From date" />
        <erp-input type="date" [(value)]="to" ariaLabel="To date" />
      </div>
      <erp-data-grid
        [columns]="columns"
        [rows]="list.rows()"
        [loading]="list.loading()"
        [error]="list.error()"
        [hasMore]="list.hasMore()"
        emptyTitle="No journals in these dates"
        emptyMessage="Sales, purchases, payments and expenses post here as they are saved."
        (loadMore)="list.more()"
        (retry)="list.reload()"
        (rowClick)="open($event)"
      />
    </erp-card>
  `,
  styles: `
    .bar {
      display: grid;
      grid-template-columns: 220px 150px 150px;
      gap: var(--sp-3);
      padding: var(--sp-3);
    }
  `,
})
export class JournalListPage {
  private readonly api = inject(LedgerApi);
  private readonly router = inject(Router);
  private readonly ctx = inject(ContextStore);
  protected readonly canPost = inject(AuthStore).can('acct.journal.post_manual');

  protected readonly kinds = [
    { value: 'manual', label: 'Typed by hand' },
    { value: 'opening', label: 'Opening balances' },
    { value: 'reversal', label: 'Reversals' },
  ];
  protected readonly kind = signal<string | null>(null);
  protected readonly from = signal(`${today().slice(0, 7)}-01`);
  protected readonly to = signal(today());
  protected readonly list = listState<JournalSummary>((cursor) => this.api.journals({ from: this.from(), to: this.to(), kind: this.kind() }, cursor));

  protected readonly columns: GridColumn<JournalSummary>[] = [
    { field: 'doc_no', header: 'Journal', width: '130px' },
    { field: 'doc_date', header: 'Date', type: 'date', width: '110px' },
    { field: 'source_type', header: 'From', width: '180px', format: journalSource },
    { field: 'memo', header: 'Note', format: (j) => j.memo ?? '' },
    { field: 'total', header: 'Amount', type: 'money', width: '140px' },
  ];

  constructor() {
    effect(() => {
      this.from();
      this.to();
      this.kind();
      this.ctx.companyId();
      this.list.reload();
    });
  }

  protected open(j: JournalSummary): void {
    void this.router.navigate(['/accounts/journals', j.id]);
  }
}
