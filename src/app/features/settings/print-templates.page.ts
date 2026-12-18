import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { toProblem } from '../../core/errors/problem';
import { ApiClient } from '../../core/http/api-client';
import { ToastService } from '../../core/notify/toast.service';
import { ButtonComponent, CardComponent, FormFieldComponent, InputComponent, PageHeaderComponent, SelectComponent } from '../../shared/ui';

interface DocType {
  doc_type: string;
  name: string;
  default_paper: string;
}
interface Summary {
  id: string;
  doc_type: string;
  name: string;
  paper: string;
  is_default: boolean;
  version: number;
}
interface Template extends Summary {
  html: string;
  css: string;
}

const PAPER_NAMES: Record<string, string> = { thermal58: 'Receipt roll 58 mm', thermal80: 'Receipt roll 80 mm', a4: 'A4', letter: 'Letter', label: 'Label' };

/** "thermal80" → "Receipt roll 80 mm". */
export function paperName(paper: string): string {
  return PAPER_NAMES[paper] ?? paper;
}

/** Problem with a layout before it is saved, or null. */
export function templateProblem(name: string, html: string): string | null {
  if (!name.trim()) return 'Give the layout a name.';
  if (!html.trim()) return 'The layout is empty. Start from the standard layout.';
  return null;
}

/** Settings → Print Layouts: the company's own layout of a printed document, started from the standard one. */
@Component({
  selector: 'erp-print-templates-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonComponent, CardComponent, FormFieldComponent, InputComponent, PageHeaderComponent, SelectComponent],
  template: `
    <erp-page-header title="Print Layouts" subtitle="Change how a printed document looks">
      <erp-select [options]="docOptions()" [value]="docType()" (valueChange)="setDoc($event)" ariaLabel="Document" placeholder="Document" />
      <erp-select [options]="paperOptions()" [value]="paper()" (valueChange)="setPaper($event)" ariaLabel="Paper" placeholder="Paper" />
    </erp-page-header>
    <div class="doc-stack">
      <erp-card [flush]="true">
        <table class="erp-table" aria-label="Print layouts">
          <thead><tr><th>Name</th><th>Paper</th><th>Used</th><th></th></tr></thead>
          <tbody>
            @for (t of list(); track t.id) {
              <tr>
                <td>{{ t.name }}</td>
                <td>{{ paperName(t.paper) }}</td>
                <td>{{ t.is_default ? 'Yes, this one prints' : '' }}</td>
                <td class="acts">
                  <button erp-button size="sm" type="button" (click)="open(t)">Open</button>
                  @if (canEdit && !t.is_default) {<button erp-button size="sm" type="button" data-use-layout (click)="use(t)">Use this one</button>}
                  @if (canDelete) {<button erp-button size="sm" variant="danger" type="button" (click)="remove(t)">Delete</button>}
                </td>
              </tr>
            } @empty {
              <tr><td colspan="4" class="muted">No own layout. This document prints in the standard layout.</td></tr>
            }
          </tbody>
        </table>
      </erp-card>

      @if (canEdit) {
        <erp-card [title]="editing() ? 'Change ' + editing()!.name : 'New layout'">
          <div class="row">
            <erp-form-field label="Name"><erp-input [(value)]="name" ariaLabel="Layout name" /></erp-form-field>
            <button erp-button type="button" data-builtin (click)="builtin()">Start from the standard layout</button>
            <button erp-button type="button" data-preview [loading]="busy()" (click)="preview()">Show it</button>
            <button erp-button variant="primary" type="button" data-save-layout [loading]="busy()" (click)="save()">{{ editing() ? 'Save changes' : 'Save as new' }}</button>
            @if (editing()) {<button erp-button type="button" (click)="clear()">New layout</button>}
          </div>
          @if (formError()) {<p class="err" role="alert">{{ formError() }}</p>}
          <div class="cols">
            <label>Layout (HTML)<textarea [value]="html()" (input)="html.set($any($event.target).value)" aria-label="Layout HTML" spellcheck="false"></textarea></label>
            <label>Style (CSS)<textarea [value]="css()" (input)="css.set($any($event.target).value)" aria-label="Layout CSS" spellcheck="false"></textarea></label>
          </div>
          @if (fields().length) {
            <details>
              <summary>What you can print ({{ fields().length }} fields)</summary>
              <p class="muted fields">@for (f of fields(); track f) {<code>{{ '{' + '{' + f + '}' + '}' }}</code> }</p>
            </details>
          }
        </erp-card>
      }

      @if (shown(); as doc) {
        <erp-card title="How it prints (sample figures)">
          <iframe title="Print preview" sandbox="" [srcdoc]="doc" data-preview-frame></iframe>
        </erp-card>
      }
    </div>
  `,
  styles: `
    .row { display: flex; gap: var(--sp-3); align-items: flex-end; flex-wrap: wrap; }
    .cols { display: grid; grid-template-columns: 2fr 1fr; gap: var(--sp-3); margin-top: var(--sp-3); }
    label { display: grid; gap: var(--sp-1); font-size: 13px; }
    textarea { width: 100%; min-height: 320px; font-family: ui-monospace, Consolas, monospace; font-size: 12px; padding: var(--sp-2); border: 1px solid var(--border); border-radius: var(--r-md); background: var(--surface); color: inherit; }
    iframe { width: 100%; height: 640px; border: 1px solid var(--border); background: #fff; }
    .acts { display: flex; gap: var(--sp-2); justify-content: flex-end; }
    .fields code { margin-inline-end: var(--sp-2); }
    .err { color: var(--danger); }
    details { margin-top: var(--sp-3); }
  `,
})
export class PrintTemplatesPage {
  private readonly http = inject(ApiClient);
  private readonly toast = inject(ToastService);
  private readonly ctx = inject(ContextStore);
  private readonly auth = inject(AuthStore);
  private readonly safe = inject(DomSanitizer);
  protected readonly paperName = paperName;
  protected readonly canEdit = this.auth.can('core.template.create') && this.auth.can('core.template.edit');
  protected readonly canDelete = this.auth.can('core.template.delete');
  private readonly docTypes = signal<DocType[]>([]);
  private readonly papers = signal<string[]>([]);
  protected readonly docOptions = computed(() => this.docTypes().map((d) => ({ value: d.doc_type, label: d.name })));
  protected readonly paperOptions = computed(() => this.papers().map((p) => ({ value: p, label: paperName(p) })));
  protected readonly docType = signal<string | null>(null);
  protected readonly paper = signal<string | null>(null);
  protected readonly list = signal<Summary[]>([]);
  protected readonly fields = signal<string[]>([]);
  protected readonly editing = signal<Template | null>(null);
  protected readonly name = signal('');
  protected readonly html = signal('');
  protected readonly css = signal('');
  protected readonly shown = signal<SafeHtml | null>(null);
  protected readonly formError = signal('');
  protected readonly busy = signal(false);

  constructor() {
    this.http.get<{ doc_types: DocType[]; papers: string[] }>('/print-data/doc-types', undefined, { silent: true }).subscribe({
      next: (r) => {
        this.docTypes.set(r.doc_types ?? []);
        this.papers.set(r.papers ?? []);
        if (!this.docType() && r.doc_types?.length) this.setDoc(r.doc_types[0].doc_type);
      },
      error: () => undefined,
    });
    effect(() => {
      if (this.ctx.companyId() && this.docType()) untracked(() => this.load());
    });
  }

  protected setDoc(docType: string | null): void {
    this.docType.set(docType);
    this.paper.set(this.docTypes().find((d) => d.doc_type === docType)?.default_paper ?? 'a4');
    this.clear();
    this.fields.set([]);
    if (docType) {
      this.http.get<{ fields: { path: string }[] | null }>(`/print-data/${docType}/schema`, undefined, { silent: true }).subscribe({
        next: (r) => this.fields.set((r.fields ?? []).map((f) => f.path)),
        error: () => undefined,
      });
    }
  }

  protected setPaper(paper: string | null): void {
    this.paper.set(paper);
    this.shown.set(null);
  }

  protected clear(): void {
    this.editing.set(null);
    this.name.set('');
    this.html.set('');
    this.css.set('');
    this.shown.set(null);
    this.formError.set('');
  }

  protected load(): void {
    this.http.get<{ items: Summary[] | null }>('/print-templates', { doc_type: this.docType() }, { silent: true }).subscribe({
      next: (r) => this.list.set(r.items ?? []),
      error: () => this.list.set([]),
    });
  }

  private fail(e: unknown): void {
    this.busy.set(false);
    const pr = toProblem(e);
    this.formError.set(pr.detail || pr.title);
  }

  protected builtin(): void {
    this.http.get<{ html: string; css: string }>('/print-templates/builtin', { doc_type: this.docType(), paper: this.paper() }, { silent: true }).subscribe({
      next: (b) => {
        this.html.set(b.html);
        this.css.set(b.css);
        this.formError.set('');
        if (!this.name().trim()) this.name.set('Our layout');
      },
      error: (e: unknown) => this.fail(e),
    });
  }

  protected open(t: Summary): void {
    this.http.get<Template>(`/print-templates/${t.id}`, undefined, { silent: true }).subscribe({
      next: (full) => {
        this.editing.set(full);
        this.paper.set(full.paper);
        this.name.set(full.name);
        this.html.set(full.html);
        this.css.set(full.css);
        this.shown.set(null);
        this.formError.set('');
      },
      error: (e: unknown) => this.fail(e),
    });
  }

  protected preview(): void {
    this.busy.set(true);
    this.formError.set('');
    this.http.postText('/print-templates/preview', { doc_type: this.docType(), paper: this.paper(), html: this.html(), css: this.css() }).subscribe({
      next: (doc) => {
        this.busy.set(false);
        // Shown in a sandboxed frame (no scripts run), so the HTML is passed through as it is.
        this.shown.set(this.safe.bypassSecurityTrustHtml(doc));
      },
      error: (e: unknown) => this.fail(e),
    });
  }

  protected save(): void {
    const p = templateProblem(this.name(), this.html());
    if (p) return this.formError.set(p);
    this.busy.set(true);
    const cur = this.editing();
    const body = { name: this.name().trim(), paper: this.paper(), html: this.html(), css: this.css() };
    const send = cur
      ? this.http.patch<Template>(`/print-templates/${cur.id}`, { ...body, version: cur.version }, { silent: true })
      : this.http.post<Template>('/print-templates', { ...body, doc_type: this.docType(), is_default: !this.list().length }, { silent: true });
    send.subscribe({
      next: (t) => {
        this.busy.set(false);
        this.editing.set(t);
        this.formError.set('');
        this.toast.success(`${t.name} saved`);
        this.load();
      },
      error: (e: unknown) => this.fail(e),
    });
  }

  protected use(t: Summary): void {
    this.http.patch<Template>(`/print-templates/${t.id}`, { version: t.version, is_default: true }, { silent: true }).subscribe({
      next: (saved) => {
        if (this.editing()?.id === saved.id) this.editing.set(saved);
        this.toast.success(`${t.name} now prints`);
        this.load();
      },
      error: (e: unknown) => this.toast.error('Not changed', toProblem(e).detail),
    });
  }

  protected remove(t: Summary): void {
    this.http.delete<void>(`/print-templates/${t.id}?version=${t.version}`, { silent: true }).subscribe({
      next: () => {
        if (this.editing()?.id === t.id) this.clear();
        this.toast.success(`${t.name} deleted`);
        this.load();
      },
      error: (e: unknown) => this.toast.error('Not deleted', toProblem(e).detail),
    });
  }
}
