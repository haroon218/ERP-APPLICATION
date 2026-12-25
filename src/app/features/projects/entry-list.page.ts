import { ChangeDetectionStrategy, Component, effect, inject, signal, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { ContextStore } from '../../core/context/context.store';
import { CardComponent, PageHeaderComponent, SelectComponent, SelectOption } from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { listState } from '../../shared/util/load';
import { trimZeros } from '../../shared/util/doc-lines';
import { Entry, EntryKind, KIND_LABEL, ProjectsApi } from './projects.api';

/** Everything recorded on every project: all timesheets, all subcontractor bills, all progress bills. */
@Component({
  selector: 'erp-project-entry-list-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CardComponent, PageHeaderComponent, SelectComponent, DataGridComponent],
  template: `
    <erp-page-header title="Project entries" subtitle="Costs, timesheets and bills of every project, newest first" back="/projects" backLabel="Projects" />
    <erp-card [flush]="true">
      <div class="toolbar">
        <erp-select class="filter" [options]="kinds" [value]="kind()" (valueChange)="kind.set($event)" [clearable]="true" placeholder="Every kind" ariaLabel="Kind" />
        <erp-select class="filter" [options]="projects()" [value]="project()" (valueChange)="project.set($event)" [clearable]="true" placeholder="Every project" ariaLabel="Project" />
      </div>
      <erp-data-grid
        [columns]="columns"
        [rows]="list.rows()"
        [loading]="list.loading()"
        [error]="list.error()"
        [hasMore]="list.hasMore()"
        emptyTitle="Nothing recorded"
        emptyMessage="Open a project and record what happens on it: material, hours, subcontractors, bills."
        (loadMore)="list.more()"
        (retry)="list.reload()"
        (rowClick)="open($event)"
      />
    </erp-card>
  `,
})
export class ProjectEntryListPage {
  private readonly api = inject(ProjectsApi);
  private readonly router = inject(Router);
  private readonly ctx = inject(ContextStore);
  protected readonly kinds = (Object.keys(KIND_LABEL) as EntryKind[]).map((value) => ({ value, label: KIND_LABEL[value] }));
  protected readonly projects = signal<SelectOption<string>[]>([]);
  protected readonly kind = signal<EntryKind | null>(null);
  protected readonly project = signal<string | null>(null);
  protected readonly list = listState<Entry>((c) => this.api.entryPage({ kind: this.kind(), project_id: this.project() ?? undefined }, c));
  protected readonly columns: GridColumn<Entry>[] = [
    { field: 'doc_no', header: 'No.', width: '130px' },
    { field: 'date', header: 'Date', type: 'date', width: '110px' },
    { field: 'project_code', header: 'Project', width: '110px' },
    { field: 'kind', header: 'What', width: '170px', format: (e) => KIND_LABEL[e.kind] ?? e.kind },
    { field: 'party_name', header: 'Who', format: (e) => e.party_name || (e.kind === 'labor' ? `${trimZeros(e.hours)} hours` : '—') },
    { field: 'description', header: 'Note' },
    { field: 'amount', header: 'Amount', type: 'money', width: '130px' },
  ];

  constructor() {
    effect(() => {
      if (this.ctx.companyId()) untracked(() => this.api.list().subscribe({ next: (r) => this.projects.set(r.map((p) => ({ value: p.id, label: `${p.code} · ${p.name}` }))), error: () => undefined }));
    });
    effect(() => {
      this.kind();
      this.project();
      this.ctx.companyId();
      untracked(() => this.list.reload());
    });
  }

  protected open(e: Entry): void {
    void this.router.navigate(['/projects/entries', e.id]);
  }
}
