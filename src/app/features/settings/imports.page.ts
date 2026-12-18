import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { toProblem } from '../../core/errors/problem';
import { ApiClient } from '../../core/http/api-client';
import { ToastService } from '../../core/notify/toast.service';
import { ButtonComponent, CardComponent, FormFieldComponent, PageHeaderComponent, SelectComponent } from '../../shared/ui';

interface ImportJob {
  id: string;
  status: string;
  total_rows: number;
  ok_rows: number;
  error_rows: number;
}
interface Preview {
  job: ImportJob;
  columns: string[] | null;
  rows: { row: number; values: Record<string, string>; errors?: Record<string, string> }[] | null;
}

/** What can be brought in, with the columns of its file (backend importers' Columns()). */
export const IMPORT_KINDS = [
  { value: 'items', label: 'Items', needed: ['name'], optional: ['code', 'barcode', 'unit', 'cost_price', 'sale_price', 'category', 'reorder_level'], sample: ['Soap bar', 'SOAP', '8961000000017', 'pcs', '60', '100', '', '20'] },
  { value: 'parties', label: 'Customers and vendors', needed: ['name'], optional: ['code', 'type', 'phone', 'whatsapp', 'email', 'tax_id', 'credit_limit', 'credit_days'], sample: ['Dealer One', '', 'customer', '03001234567', '', '', '', '50000', '30'] },
  { value: 'opening_stock', label: 'Opening stock', needed: ['item_code', 'qty', 'unit_cost'], optional: ['lot_no', 'expiry_date', 'warehouse', 'date'], sample: ['SOAP', '14', '60', '', '', '', ''] },
];

/** A sample file for a kind: the heading row and one example row. */
export function sampleCsv(kind: string): string {
  const k = IMPORT_KINDS.find((x) => x.value === kind) ?? IMPORT_KINDS[0];
  return [...k.needed, ...k.optional].join(',') + '\n' + k.sample.join(',') + '\n';
}

/** Settings → Import: bring items, customers and vendors, or opening stock in from a spreadsheet saved as CSV. */
@Component({
  selector: 'erp-imports-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonComponent, CardComponent, FormFieldComponent, PageHeaderComponent, SelectComponent],
  template: `
    <erp-page-header title="Import" subtitle="Bring your lists in from a spreadsheet saved as CSV" />
    <div class="doc-stack">
      <erp-card title="1. Choose the file">
        <div class="row">
          <erp-form-field label="What is in the file"><erp-select [options]="kinds" [value]="kind()" (valueChange)="setKind($event ?? 'items')" ariaLabel="What to import" /></erp-form-field>
          <erp-form-field label="File (.csv)"><input type="file" accept=".csv,text/csv" aria-label="CSV file" (change)="pick($event)" /></erp-form-field>
          <button erp-button variant="primary" type="button" data-upload [loading]="busy()" [disabled]="!file()" (click)="upload()">Check the file</button>
        </div>
        <p class="muted">
          The first row holds the column names. Needed: <strong>{{ info().needed.join(', ') }}</strong>. You may add: {{ info().optional.join(', ') }}.
          <button erp-button size="sm" type="button" data-sample (click)="sample()">Get a sample file</button>
        </p>
        @if (formError()) {<p class="err" role="alert">{{ formError() }}</p>}
      </erp-card>

      @if (preview(); as p) {
        <erp-card title="2. Check and bring in" [flush]="true">
          <div class="pad row">
            <span data-import-summary>{{ p.job.ok_rows }} row(s) are fine, {{ p.job.error_rows }} have a problem.</span>
            @if (p.job.status === 'committed') {
              <strong data-import-done>Brought in.</strong>
            } @else {
              <button erp-button variant="primary" type="button" data-commit [loading]="busy()" [disabled]="p.job.ok_rows === 0 || p.job.error_rows > 0" (click)="commit(p.job)">Bring in {{ p.job.ok_rows }} row(s)</button>
              @if (p.job.error_rows > 0) {<span class="err">Correct the file and check it again.</span>}
            }
          </div>
          <table class="erp-table" aria-label="Import preview">
            <thead>
              <tr><th class="num">Row</th>@for (c of p.columns ?? []; track c) {<th>{{ c }}</th>}<th>Problem</th></tr>
            </thead>
            <tbody>
              @for (r of p.rows ?? []; track r.row) {
                <tr [class.bad]="problems(r.errors)">
                  <td class="num">{{ r.row }}</td>
                  @for (c of p.columns ?? []; track c) {<td>{{ r.values[c] }}</td>}
                  <td class="err">{{ problems(r.errors) }}</td>
                </tr>
              }
            </tbody>
          </table>
        </erp-card>
      }
    </div>
  `,
  styles: `
    .row { display: flex; gap: var(--sp-3); align-items: flex-end; flex-wrap: wrap; }
    .pad { padding: var(--sp-3) var(--sp-4); align-items: center; }
    .err { color: var(--danger); }
    .muted { color: var(--text-muted); margin-top: var(--sp-3); }
  `,
})
export class ImportsPage {
  private readonly http = inject(ApiClient);
  private readonly toast = inject(ToastService);
  protected readonly kinds = IMPORT_KINDS.map((k) => ({ value: k.value, label: k.label }));
  protected readonly kind = signal('items');
  protected readonly info = computed(() => IMPORT_KINDS.find((k) => k.value === this.kind()) ?? IMPORT_KINDS[0]);
  protected readonly file = signal<File | null>(null);
  protected readonly preview = signal<Preview | null>(null);
  protected readonly formError = signal('');
  protected readonly busy = signal(false);

  protected setKind(kind: string): void {
    this.kind.set(kind);
    this.preview.set(null);
  }

  /** Saves the sample as a file (a data: link is blocked by the framework). */
  protected sample(): void {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([sampleCsv(this.kind())], { type: 'text/csv' }));
    a.download = `${this.kind()}-sample.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  protected pick(e: Event): void {
    this.file.set((e.target as HTMLInputElement).files?.[0] ?? null);
    this.preview.set(null);
    this.formError.set('');
  }

  protected problems(errors?: Record<string, string>): string {
    return Object.entries(errors ?? {}).map(([k, v]) => `${k}: ${v}`).join('; ');
  }

  private fail(e: unknown): void {
    this.busy.set(false);
    const pr = toProblem(e);
    this.formError.set(pr.detail || pr.title);
  }

  protected upload(): void {
    const file = this.file();
    if (!file) return;
    const form = new FormData();
    form.append('entity', this.kind());
    form.append('file', file, file.name);
    this.busy.set(true);
    this.formError.set('');
    this.http.post<ImportJob>('/core/imports', form, { silent: true }).subscribe({
      next: (job) => this.show(job.id),
      error: (e: unknown) => this.fail(e),
    });
  }

  private show(jobId: string): void {
    this.http.get<Preview>(`/core/imports/${jobId}/preview`, undefined, { silent: true }).subscribe({
      next: (p) => {
        this.busy.set(false);
        this.preview.set(p);
      },
      error: (e: unknown) => this.fail(e),
    });
  }

  protected commit(job: ImportJob): void {
    this.busy.set(true);
    this.http.post<ImportJob>(`/core/imports/${job.id}/commit`, {}, { silent: true }).subscribe({
      next: (done) => {
        this.busy.set(false);
        this.toast.success(`${done.ok_rows} row(s) brought in`);
        this.preview.update((p) => (p ? { ...p, job: done } : p));
      },
      error: (e: unknown) => this.fail(e),
    });
  }
}
