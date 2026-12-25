import { ChangeDetectionStrategy, Component, computed, effect, inject, input, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { DayPipe, MoneyPipe, QtyPipe } from '../../shared/pipes/format.pipes';
import { BadgeComponent, CardComponent, ErrorStateComponent, PageHeaderComponent, SkeletonComponent } from '../../shared/ui';
import { dec } from '../../shared/util/decimal';
import { loadState } from '../../shared/util/load';
import { LINKS } from '../reports/link-style';
import { EntryDetail, KIND_LABEL, ProjectsApi, isBill } from './projects.api';

/** One thing recorded on a project: its lines, what is held back and the journal it posted. */
@Component({
  selector: 'erp-project-entry-detail-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, DayPipe, MoneyPipe, QtyPipe, BadgeComponent, CardComponent, ErrorStateComponent, PageHeaderComponent, SkeletonComponent],
  template: `
    @if (entry.error(); as err) {
      <erp-page-header title="Project entry" back="/projects/entries" backLabel="Project entries" />
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (!entry.data()) {
      <erp-page-header title="Project entry" back="/projects/entries" backLabel="Project entries" />
      <erp-card><erp-skeleton [lines]="5" height="28px" /></erp-card>
    } @else {
      @let e = entry.data()!;
      <erp-page-header [title]="kind() + ' ' + e.doc_no" [subtitle]="e.description || 'Project ' + e.project_code" [back]="'/projects/' + e.project_id" [backLabel]="'Project ' + e.project_code">
        @if (toBill()) {<erp-badge header-badge [tone]="e.billed ? 'success' : 'warning'">{{ e.billed ? 'Billed to the customer' : 'To bill to the customer' }}</erp-badge>}
      </erp-page-header>
      <div class="kpis">
        <div><b>{{ e.amount | money }}</b><span>{{ bill() ? 'Work billed' : 'Cost of the project' }}</span></div>
        @if (positive(e.retention)) {
          <div><b>{{ e.retention | money }}</b><span>Held back</span></div>
          <div><b>{{ owed() | money }}</b><span>{{ bill() ? 'The customer owes' : 'Owed now' }}</span></div>
        }
        @if (positive(e.hours)) {<div><b>{{ e.hours | qty }}</b><span>Hours</span></div>}
        @if (toBill()) {<div><b>{{ e.billable_amount | money }}</b><span>Billed on at</span></div>}
      </div>
      <div class="doc-split">
        <erp-card title="Lines" [flush]="true">
          @if ((e.lines ?? []).length) {
            <div class="wide">
              <table class="erp-table">
                <thead><tr><th>{{ e.kind === 'labor' ? 'Who worked' : e.kind === 'material' ? 'Material' : 'What' }}</th><th class="num">{{ e.kind === 'labor' ? 'Hours' : 'Qty' }}</th><th class="num">Rate</th>@if (billRates()) {<th class="num">Bill rate</th>}<th class="num">Amount</th></tr></thead>
                <tbody>
                  @for (l of e.lines ?? []; track $index) {
                    <tr>
                      <td>@if (l.item_id) {<a [routerLink]="['/items', l.item_id]">{{ l.text }}</a>} @else {{{ l.text }}}</td>
                      <td class="num">{{ l.qty | qty }}</td>
                      <td class="num">{{ l.rate | money }}</td>
                      @if (billRates()) {<td class="num">{{ l.bill_rate | money }}</td>}
                      <td class="num">{{ l.amount | money }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          } @else {
            <p class="pad muted">One amount, without lines.</p>
          }
        </erp-card>
        <erp-card title="Details" [flush]="true">
          <ul class="rows">
            <li><span class="muted">Date</span><b>{{ e.date | day }}</b></li>
            <li><span class="muted">Project</span><a [routerLink]="['/projects', e.project_id]">{{ e.project_code }}</a></li>
            @if (e.party_name) {<li><span class="muted">{{ bill() ? 'Customer' : 'Subcontractor' }}</span><a [routerLink]="['/parties', bill() ? 'customers' : 'vendors', e.party_id]">{{ e.party_name }}</a></li>}
            @if (canJournal && e.journal_id) {<li><span class="muted">In the books</span><a [routerLink]="['/accounts/journals', e.journal_id]">Journal</a></li>}
          </ul>
        </erp-card>
      </div>
    }
  `,
  styles: [LINKS, `.wide { overflow-x: auto; } .pad { margin: 0; padding: 12px 18px; } .rows b { font-weight: 500; }`],
})
export class ProjectEntryDetailPage {
  private readonly api = inject(ProjectsApi);
  protected readonly canJournal = inject(AuthStore).can('acct.journal.view');
  readonly id = input.required<string>();
  protected readonly entry = loadState<EntryDetail>();
  protected readonly kind = computed(() => KIND_LABEL[this.entry.data()?.kind ?? 'expense']);
  protected readonly bill = computed(() => !!this.entry.data() && isBill(this.entry.data()!.kind));
  protected readonly toBill = computed(() => this.positive(this.entry.data()?.billable_amount ?? '0'));
  protected readonly billRates = computed(() => (this.entry.data()?.lines ?? []).some((l) => this.positive(l.bill_rate)));
  protected readonly owed = computed(() => dec(this.entry.data()?.amount || '0').minus(dec(this.entry.data()?.retention || '0')).toString());

  constructor() {
    effect(() => {
      this.id();
      untracked(() => this.load());
    });
  }

  protected load(): void {
    this.entry.run(this.api.entry(this.id()));
  }

  protected positive(v: string): boolean {
    return dec(v || '0').gt(0);
  }
}
