import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { DatePipe } from '@angular/common';
import { Observable, map } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ApiClient } from '../../core/http/api-client';
import { ToastService } from '../../core/notify/toast.service';
import { Category, LookupApi } from '../../shared/data/lookup.api';
import {
  BadgeComponent,
  ButtonComponent,
  CardComponent,
  DecimalInputComponent,
  DialogComponent,
  EmptyStateComponent,
  IconComponent,
  ErrorStateComponent,
  FormFieldComponent,
  InputComponent,
  PageHeaderComponent,
  SelectComponent,
} from '../../shared/ui';
import { dec, formatMoney } from '../../shared/util/decimal';

/** inventory.Markdown (X6, ADR-0051). */
export interface Markdown {
  id: string;
  doc_no: string;
  name: string;
  percent: string;
  season: string | null;
  collection: string | null;
  category_id: string | null;
  status: 'applied' | 'reverted';
  created_at: string;
  items: number;
  lines?: { item_id: string; code: string; name: string; old_price: string; new_price: string }[] | null;
}

/** Problem with a markdown form, or null. */
export function markdownProblem(name: string, percent: string, season: string, collection: string, category: string): string | null {
  if (!name.trim()) return 'Give the markdown a name.';
  const p = dec(percent || 0);
  if (!p.gt(0) || !p.lt(100)) return 'The markdown is a percent between 0 and 100.';
  if (!season.trim() && !collection.trim() && !category) return 'Choose a season, a collection or a category.';
  return null;
}

/** The price after the cut, to the cent (as the server works it out). */
export function markedDown(price: string, percent: string): string {
  return dec(price).times(dec(100).minus(dec(percent || 0))).div(100).toFixed(2);
}

/**
 * Stock → Markdowns (X6): cut the sale price of a season, a collection or a category by a percent. The old prices
 * are kept, so a markdown can be undone (items repriced since keep their new price).
 */
@Component({
  selector: 'erp-markdowns-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DatePipe,
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    DecimalInputComponent,
    DialogComponent,
    EmptyStateComponent,
    IconComponent,
    ErrorStateComponent,
    FormFieldComponent,
    InputComponent,
    PageHeaderComponent,
    SelectComponent,
  ],
  template: `
    <erp-page-header title="Markdowns" subtitle="Cut prices for a season, a collection or a category, and undo it later">
      @if (canCreate) {<button erp-button variant="primary" type="button" data-new-markdown (click)="start()"><erp-icon name="plus" [size]="16" />New markdown</button>}
    </erp-page-header>
    @if (error(); as err) {
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else {
      <erp-card [flush]="true"><div class="scroll">
        <table class="erp-table" aria-label="Markdowns">
          <thead><tr><th>No.</th><th>Name</th><th>Applies to</th><th class="num">Off</th><th class="num">Items</th><th>Made</th><th>Status</th><th></th></tr></thead>
          <tbody>
            @for (m of rows(); track m.id) {
              <tr>
                <td>{{ m.doc_no }}</td>
                <td><strong>{{ m.name }}</strong></td>
                <td>{{ scope(m) }}</td>
                <td class="num">{{ pct(m.percent) }}%</td>
                <td class="num">{{ m.items }}</td>
                <td>{{ m.created_at | date: 'mediumDate' }}</td>
                <td><erp-badge [tone]="m.status === 'applied' ? 'success' : 'neutral'">{{ m.status === 'applied' ? 'In force' : 'Undone' }}</erp-badge></td>
                <td><div class="acts">
                  <button erp-button size="sm" type="button" (click)="open(m)">Items</button>
                  @if (m.status === 'applied' && canEdit) {<button erp-button size="sm" type="button" (click)="undoing.set(m)">Undo</button>}
                </div></td>
              </tr>
            } @empty {
              <tr><td colspan="8">
                <erp-empty-state title="No markdowns yet" message="Give a season, collection or category a lasting price cut, for example 30% off Summer 2027.">
                  @if (canCreate) {<button erp-button variant="primary" type="button" (click)="start()">New markdown</button>}
                </erp-empty-state>
              </td></tr>
            }
          </tbody>
        </table>
      </div></erp-card>
    }

    <erp-dialog title="New markdown" [side]="true" width="460px" [(visible)]="formOpen">
      <div class="doc-head">
        <erp-form-field label="Name" [required]="true"><erp-input [(value)]="fName" ariaLabel="Markdown name" placeholder="End of season" /></erp-form-field>
        <erp-form-field label="Percent off" [required]="true"><erp-decimal-input [(value)]="fPercent" [precision]="2" ariaLabel="Percent off" /></erp-form-field>
      </div>
      <p class="lbl">What to cut</p>
      <div class="doc-head">
        <erp-form-field label="Season"><erp-input [(value)]="fSeason" ariaLabel="Markdown season" placeholder="Summer 2027" /></erp-form-field>
        <erp-form-field label="Collection"><erp-input [(value)]="fCollection" ariaLabel="Markdown collection" /></erp-form-field>
        <erp-form-field label="Category"><erp-select [options]="categoryOptions()" [(value)]="fCategory" ariaLabel="Markdown category" /></erp-form-field>
      </div>
      <p class="muted">Give at least one. Every priced item matching all that you give is cut, variants included. Its old price is kept.</p>
      @if (fError()) {<p class="err" role="alert">{{ fError() }}</p>}
      <div dialog-footer class="acts">
        <button erp-button type="button" (click)="formOpen.set(false)">Go back</button>
        <button erp-button variant="primary" type="button" data-apply-markdown [loading]="busy()" (click)="apply()">Mark down</button>
      </div>
    </erp-dialog>

    <erp-dialog [title]="(shown()?.doc_no ?? '') + ' · ' + (shown()?.name ?? '')" [side]="true" width="620px" [(visible)]="itemsOpen">
      <div class="scroll"><table class="erp-table" aria-label="Marked down items">
        <thead><tr><th>Code</th><th>Item</th><th class="num">Was</th><th class="num">Now</th></tr></thead>
        <tbody>
          @for (l of shown()?.lines ?? []; track l.item_id) {
            <tr><td>{{ l.code }}</td><td>{{ l.name }}</td><td class="num">{{ money(l.old_price) }}</td><td class="num">{{ money(l.new_price) }}</td></tr>
          }
        </tbody>
      </table></div>
      <div dialog-footer class="acts"><button erp-button type="button" (click)="itemsOpen.set(false)">Close</button></div>
    </erp-dialog>

    <erp-dialog [title]="'Undo ' + (undoing()?.name ?? '') + '?'" [visible]="!!undoing()" (visibleChange)="$event || undoing.set(null)">
      <p>Items still at the marked-down price go back to their old price. Items repriced since keep their new price.</p>
      <div dialog-footer class="acts">
        <button erp-button type="button" (click)="undoing.set(null)">Go back</button>
        <button erp-button variant="primary" type="button" (click)="revert(undoing()!)">Undo markdown</button>
      </div>
    </erp-dialog>
  `,
  styles: `
    .acts { display: flex; gap: var(--sp-2); justify-content: flex-end; }
    .scroll { overflow-x: auto; }
    @media (max-width: 720px) { .scroll > table { min-width: 620px; } }
    .lbl { margin: var(--sp-5) 0 var(--sp-3); font-weight: 600; }
    .err { color: var(--danger); }
    p.muted { font-size: 13px; }
  `,
})
export class MarkdownsPage {
  private readonly api = inject(ApiClient);
  private readonly lookups = inject(LookupApi);
  private readonly toast = inject(ToastService);
  private readonly ctx = inject(ContextStore);
  private readonly auth = inject(AuthStore);
  protected readonly canCreate = this.auth.can('inventory.markdown.create');
  protected readonly canEdit = this.auth.can('inventory.markdown.edit');

  protected readonly rows = signal<Markdown[]>([]);
  protected readonly error = signal<ProblemDetails | null>(null);
  private readonly categories = signal<Category[]>([]);
  protected readonly categoryOptions = computed(() => [{ value: '', label: 'Any category' }, ...this.categories().map((c) => ({ value: c.id, label: c.name }))]);
  protected readonly busy = signal(false);

  protected readonly formOpen = signal(false);
  protected readonly fName = signal('');
  protected readonly fPercent = signal('');
  protected readonly fSeason = signal('');
  protected readonly fCollection = signal('');
  protected readonly fCategory = signal('');
  protected readonly fError = signal('');

  protected readonly undoing = signal<Markdown | null>(null);
  protected readonly itemsOpen = signal(false);
  protected readonly shown = signal<Markdown | null>(null);

  constructor() {
    this.lookups.categories().subscribe({ next: (c) => this.categories.set(c), error: () => this.categories.set([]) });
    effect(() => {
      if (this.ctx.companyId()) untracked(() => this.load());
    });
  }

  private list(): Observable<Markdown[]> {
    return this.api.get<{ items: Markdown[] | null }>('/inventory/markdowns', undefined, { silent: true }).pipe(map((r) => r.items ?? []));
  }

  protected load(): void {
    this.error.set(null);
    this.list().subscribe({ next: (r) => this.rows.set(r), error: (e: unknown) => this.error.set(toProblem(e)) });
  }

  protected money(v: string): string {
    return formatMoney(v);
  }

  protected pct(v: string): string {
    return dec(v).toFixed(2).replace(/\.?0+$/, '');
  }

  protected scope(m: Markdown): string {
    const parts: string[] = [];
    if (m.season) parts.push(m.season);
    if (m.collection) parts.push(m.collection);
    if (m.category_id) parts.push(this.categories().find((c) => c.id === m.category_id)?.name ?? 'A category');
    return parts.join(' · ') || 'Chosen items';
  }

  protected start(): void {
    this.fName.set('');
    this.fPercent.set('');
    this.fSeason.set('');
    this.fCollection.set('');
    this.fCategory.set('');
    this.fError.set('');
    this.formOpen.set(true);
  }

  protected apply(): void {
    const p = markdownProblem(this.fName(), this.fPercent(), this.fSeason(), this.fCollection(), this.fCategory());
    if (p) return this.fError.set(p);
    this.busy.set(true);
    const body = {
      name: this.fName().trim(),
      percent: this.fPercent(),
      season: this.fSeason().trim() || undefined,
      collection: this.fCollection().trim() || undefined,
      category_id: this.fCategory() || undefined,
    };
    this.api.post<Markdown>('/inventory/markdowns', body, { silent: true }).subscribe({
      next: (m) => {
        this.busy.set(false);
        this.formOpen.set(false);
        this.toast.success(`${m.doc_no}: ${m.items} items marked down`);
        this.load();
        this.shown.set(m);
        this.itemsOpen.set(true);
      },
      error: (e: unknown) => {
        this.busy.set(false);
        const pr = toProblem(e);
        this.fError.set(pr.detail || pr.title);
      },
    });
  }

  protected open(m: Markdown): void {
    this.api.get<Markdown>(`/inventory/markdowns/${m.id}`, undefined, { silent: true }).subscribe({
      next: (full) => {
        this.shown.set(full);
        this.itemsOpen.set(true);
      },
      error: (e: unknown) => this.toast.problem(toProblem(e)),
    });
  }

  protected revert(m: Markdown): void {
    this.undoing.set(null);
    this.api.post<Markdown>(`/inventory/markdowns/${m.id}/revert`, {}, { silent: true }).subscribe({
      next: () => {
        this.toast.success(`${m.doc_no} undone`, 'Items still at the marked-down price are back to their old price.');
        this.load();
      },
      error: (e: unknown) => this.toast.problem(toProblem(e)),
    });
  }
}
