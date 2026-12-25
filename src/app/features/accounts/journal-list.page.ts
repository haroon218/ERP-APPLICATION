import { ChangeDetectionStrategy, Component, DestroyRef, effect, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import { ButtonComponent, CardComponent, PageHeaderComponent, SelectComponent } from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { listState, today } from '../../shared/util/load';
import { PeriodPickerComponent } from './period-picker';
import { JOURNAL_SOURCES, JournalSummary, LedgerApi, journalSource } from './ledger.api';
import { LINKS } from '../reports/link-style';

/** Accounts → Journal entries: every journal the books hold, the ones documents posted and the ones typed by hand. */
@Component({
  selector: 'erp-journal-list-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, ButtonComponent, CardComponent, PageHeaderComponent, SelectComponent, DataGridComponent, PeriodPickerComponent],
  template: `
    <erp-page-header title="Journal entries" subtitle="Every posting in the books: from documents and by hand">
      @if (canPost) {
        <a erp-button routerLink="/accounts/opening-balances">Opening balances</a>
        <a erp-button variant="primary" routerLink="/accounts/journals/new">New journal entry <kbd>Alt N</kbd></a>
      }
    </erp-page-header>
    <erp-card [flush]="true">
      <div class="toolbar">
        <div class="seg" role="group" aria-label="Kind of journal">
          @for (k of kinds; track k.value) {
            <button type="button" [class.on]="kind() === k.value" [attr.aria-pressed]="kind() === k.value" (click)="kind.set(k.value)">{{ k.label }}</button>
          }
        </div>
        <erp-period-picker class="end" [(from)]="from" [(to)]="to" />
        <erp-select class="filter" [options]="sources" [value]="source()" (valueChange)="source.set($event)" [clearable]="true" placeholder="Any source" ariaLabel="Source document" />
      </div>
      <erp-data-grid
        [columns]="columns"
        [rows]="list.rows()"
        [loading]="list.loading()"
        [error]="list.error()"
        [hasMore]="list.hasMore()"
        emptyTitle="No journals in these dates"
        emptyMessage="Sales, purchases, payments and expenses post here as they are saved. Choose another period to see older ones."
        (loadMore)="list.more()"
        (retry)="list.reload()"
        (rowClick)="open($event)"
      />
    </erp-card>
  `,
  styles: LINKS,
})
export class JournalListPage {
  private readonly api = inject(LedgerApi);
  private readonly router = inject(Router);
  private readonly ctx = inject(ContextStore);
  protected readonly canPost = inject(AuthStore).can('acct.journal.post_manual');

  protected readonly kinds = [
    { value: null, label: 'All' },
    { value: 'manual', label: 'Typed by hand' },
    { value: 'opening', label: 'Opening balances' },
    { value: 'reversal', label: 'Reversals' },
  ];
  protected readonly kind = signal<string | null>(null);
  protected readonly sources = JOURNAL_SOURCES;
  protected readonly source = signal<string | null>(null);
  protected readonly from = signal(`${today().slice(0, 7)}-01`);
  protected readonly to = signal(today());
  protected readonly list = listState<JournalSummary>((cursor) => this.api.journals({ from: this.from(), to: this.to(), kind: this.kind(), source: this.source() }, cursor));

  protected readonly columns: GridColumn<JournalSummary>[] = [
    { field: 'doc_no', header: 'Journal', width: '130px' },
    { field: 'doc_date', header: 'Date', type: 'date', width: '130px' },
    { field: 'source_type', header: 'From', width: '180px', format: journalSource },
    { field: 'memo', header: 'Note', format: (j) => j.memo ?? '' },
    { field: 'total', header: 'Amount', type: 'money', width: '140px' },
  ];

  constructor() {
    if (this.canPost) {
      inject(ShortcutService).registerFor(inject(DestroyRef), [
        { combo: 'alt+n', description: 'New journal entry', handler: () => void this.router.navigateByUrl('/accounts/journals/new') },
      ]);
    }
    effect(() => {
      this.from();
      this.to();
      this.kind();
      this.source();
      this.ctx.companyId();
      this.list.reload();
    });
  }

  protected open(j: JournalSummary): void {
    void this.router.navigate(['/accounts/journals', j.id]);
  }
}
