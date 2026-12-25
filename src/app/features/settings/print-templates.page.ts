import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { toProblem } from '../../core/errors/problem';
import { ApiClient } from '../../core/http/api-client';
import { ToastService } from '../../core/notify/toast.service';
import {
  BadgeComponent,
  ButtonComponent,
  CardComponent,
  DialogComponent,
  FormActionsComponent,
  FormFieldComponent,
  InputComponent,
  PageHeaderComponent,
  SelectComponent,
} from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';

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
/** templates.TemplateVersion */
interface Version {
  version: number;
  name: string;
  html: string;
  css: string;
  created_at: string;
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
  imports: [DatePipe, BadgeComponent, ButtonComponent, CardComponent, DataGridComponent, DialogComponent, FormActionsComponent, FormFieldComponent, InputComponent, PageHeaderComponent, SelectComponent],
  template: `
    @if (!working()) {
      <erp-page-header title="Print layouts" subtitle="How your invoices, receipts and other documents look on paper">
        @if (canEdit) {
          <button erp-button variant="primary" type="button" (click)="start()">New layout</button>
        }
      </erp-page-header>
      <erp-card [flush]="true">
        <div class="toolbar">
          <erp-select class="filter" [options]="docOptions()" [value]="docType()" (valueChange)="setDoc($event)" ariaLabel="Document" placeholder="Document" />
          <span class="end muted">{{ list().length ? 'The one in use prints.' : 'Prints in the standard layout.' }}</span>
        </div>
        <erp-data-grid
          [columns]="columns"
          [rows]="list()"
          [loading]="loading()"
          emptyTitle="This document prints in the standard layout"
          emptyMessage="Make your own layout to change the text, columns or logo."
          (rowClick)="open($event)"
        >
          <button grid-empty-action erp-button type="button" (click)="showStandard()">See the standard layout</button>
        </erp-data-grid>
      </erp-card>
      @if (formError()) {<div class="note note-danger" role="alert">{{ formError() }}</div>}
    } @else {
      <erp-page-header [title]="editing()?.name ?? 'New layout'" [subtitle]="docName() + ', ' + paperName(paper() ?? '')">
        @if (editing()?.is_default) {<erp-badge header-badge tone="success">In use</erp-badge>}
        <button erp-button type="button" (click)="clear()">Back to the list</button>
        @if (editing(); as t) {
          <button erp-button type="button" (click)="showVersions()">Earlier versions</button>
          @if (canEdit && !t.is_default) {<button erp-button type="button" data-use-layout (click)="use(t)">Use this one</button>}
          @if (canDelete) {<button erp-button variant="ghost" type="button" (click)="confirm.set(true)">Delete</button>}
        }
      </erp-page-header>
      <div class="work">
        <erp-card>
          <div class="doc-stack">
            @if (formError()) {<div class="note note-danger" role="alert">{{ formError() }}</div>}
            <div class="doc-head">
              <erp-form-field label="Name" [required]="true"><erp-input [(value)]="name" [disabled]="!canEdit" ariaLabel="Layout name" /></erp-form-field>
              <erp-form-field label="Paper"><erp-select [options]="paperOptions()" [value]="paper()" (valueChange)="setPaper($event)" [disabled]="!canEdit || !!editing()" ariaLabel="Paper" /></erp-form-field>
            </div>
            <div class="bar">
              <div class="seg" role="radiogroup" aria-label="Part of the layout">
                <button type="button" role="radio" [attr.aria-checked]="part() === 'html'" (click)="part.set('html')">Layout</button>
                <button type="button" role="radio" [attr.aria-checked]="part() === 'css'" (click)="part.set('css')">Style</button>
                <button type="button" role="radio" [attr.aria-checked]="part() === 'fields'" (click)="part.set('fields')">Fields ({{ fields().length }})</button>
              </div>
              @if (canEdit) {<button erp-button size="sm" type="button" data-builtin (click)="builtin()">Fill in the standard layout</button>}
            </div>
            @switch (part()) {
              @case ('html') {<textarea [value]="html()" [readOnly]="!canEdit" (input)="html.set($any($event.target).value)" aria-label="Layout HTML" spellcheck="false"></textarea>}
              @case ('css') {<textarea [value]="css()" [readOnly]="!canEdit" (input)="css.set($any($event.target).value)" aria-label="Layout CSS" spellcheck="false"></textarea>}
              @case ('fields') {
                <div>
                  <p class="muted">Write a field in the layout and its value prints there. Click one to copy it.</p>
                  <div class="fields">
                    @for (f of fields(); track f) {<button type="button" (click)="copyField(f)"><code>{{ '{' + '{' + f + '}' + '}' }}</code></button>}
                  </div>
                </div>
              }
            }
          </div>
        </erp-card>
        <erp-card title="How it prints (sample figures)">
          <button erp-button header-actions size="sm" type="button" data-preview [loading]="previewing()" (click)="preview()">Refresh</button>
          @if (shown(); as doc) {
            <iframe title="Print preview" sandbox="" [srcdoc]="doc" data-preview-frame></iframe>
          } @else {
            <p class="muted">Fill in the layout, then press Refresh to see it.</p>
          }
        </erp-card>
      </div>
      @if (canEdit) {
        <erp-form-actions>
          <button erp-button type="button" (click)="clear()">Cancel</button>
          <button erp-button variant="primary" type="button" data-save-layout [loading]="busy()" (click)="save()">{{ editing() ? 'Save changes' : 'Save layout' }}</button>
        </erp-form-actions>
      }
    }

    <erp-dialog title="Earlier versions" [side]="true" [(visible)]="versionsOpen" width="480px">
      <ul class="rows">
        @for (v of versions(); track v.version) {
          <li class="ver">
            <span><strong>Version {{ v.version }}</strong><br /><span class="muted">{{ v.created_at | date: 'yyyy-MM-dd HH:mm' }} · {{ v.name }}</span></span>
            @if (v.version === editing()?.version) {
              <erp-badge tone="success">Current</erp-badge>
            } @else {
              <span class="bar">
                <button erp-button size="sm" type="button" (click)="previewVersion(v)">See</button>
                @if (canEdit) {<button erp-button size="sm" type="button" [loading]="busy()" (click)="restore(v)">Bring back</button>}
              </span>
            }
          </li>
        } @empty {
          <li class="muted">No earlier version.</li>
        }
      </ul>
    </erp-dialog>
    <erp-dialog title="Delete this layout?" [(visible)]="confirm">
      <p>{{ editing()?.name }} is deleted. The document then prints in another layout of yours, or in the standard one.</p>
      <ng-container dialog-footer>
        <button erp-button type="button" (click)="confirm.set(false)">Cancel</button>
        <button erp-button variant="danger" type="button" (click)="remove()">Delete layout</button>
      </ng-container>
    </erp-dialog>
    <erp-dialog title="Standard layout" [(visible)]="standardOpen" width="900px">
      @if (shown(); as doc) {<iframe title="Standard layout" sandbox="" [srcdoc]="doc"></iframe>}
    </erp-dialog>
  `,
  styles: `
    .work {
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
      gap: var(--sp-4);
      align-items: start;
    }
    .bar,
    .ver {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: var(--sp-2);
    }
    textarea {
      inline-size: 100%;
      min-block-size: 460px;
      padding: var(--sp-2);
      border: 1px solid var(--border);
      border-radius: var(--r-md);
      background: var(--surface);
      color: inherit;
      font-family: ui-monospace, Consolas, monospace;
      font-size: 12px;
      direction: ltr;
    }
    iframe {
      inline-size: 100%;
      block-size: 600px;
      border: 1px solid var(--border);
      background: #fff;
    }
    .fields {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      max-block-size: 420px;
      overflow: auto;
    }
    .fields button {
      padding: 4px 8px;
      border: 1px solid var(--border);
      border-radius: var(--r-sm);
      background: var(--surface);
      color: inherit;
      cursor: pointer;
    }
    @media (max-width: 1100px) {
      .work {
        grid-template-columns: minmax(0, 1fr);
      }
    }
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
  protected readonly loading = signal(true);
  protected readonly previewing = signal(false);
  /** The editor is open (a new layout, or `editing`). */
  protected readonly working = signal(false);
  protected readonly part = signal<'html' | 'css' | 'fields'>('html');
  protected readonly versions = signal<Version[]>([]);
  protected readonly versionsOpen = signal(false);
  protected readonly standardOpen = signal(false);
  protected readonly confirm = signal(false);
  protected readonly docName = computed(() => this.docTypes().find((d) => d.doc_type === this.docType())?.name ?? '');
  protected readonly columns: GridColumn<Summary>[] = [
    { field: 'name', header: 'Name' },
    { field: 'paper', header: 'Paper', format: (t) => paperName(t.paper) },
    { field: 'version', header: 'Version', width: '100px', format: (t) => String(t.version) },
    { field: 'is_default', header: 'State', type: 'badge', width: '120px', format: (t) => (t.is_default ? 'In use' : 'Not used'), tone: (t) => (t.is_default ? 'success' : 'neutral') },
  ];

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
    this.working.set(false);
    this.versionsOpen.set(false);
    this.editing.set(null);
    this.name.set('');
    this.html.set('');
    this.css.set('');
    this.shown.set(null);
    this.formError.set('');
  }

  protected load(): void {
    this.http.get<{ items: Summary[] | null }>('/print-templates', { doc_type: this.docType() }, { silent: true }).subscribe({
      next: (r) => {
        this.list.set(r.items ?? []);
        this.loading.set(false);
      },
      error: () => {
        this.list.set([]);
        this.loading.set(false);
      },
    });
  }

  private fail(e: unknown): void {
    this.busy.set(false);
    const pr = toProblem(e);
    this.formError.set(pr.detail || pr.title);
  }

  /** A new layout starts from the standard one. */
  protected start(): void {
    this.clear();
    this.working.set(true);
    this.part.set('html');
    this.builtin();
  }

  protected copyField(f: string): void {
    void navigator.clipboard?.writeText('{' + '{' + f + '}' + '}').then(() => this.toast.success('Copied'));
  }

  protected showStandard(): void {
    this.http.get<{ html: string; css: string }>('/print-templates/builtin', { doc_type: this.docType(), paper: this.paper() }, { silent: true }).subscribe({
      next: (b) => this.render(b.html, b.css, () => this.standardOpen.set(true)),
      error: (e: unknown) => this.fail(e),
    });
  }

  protected showVersions(): void {
    const t = this.editing();
    if (!t) return;
    this.versionsOpen.set(true);
    this.http.get<{ items: Version[] | null }>(`/print-templates/${t.id}/versions`, undefined, { silent: true }).subscribe({
      next: (r) => this.versions.set(r.items ?? []),
      error: (e: unknown) => this.fail(e),
    });
  }

  protected previewVersion(v: Version): void {
    this.render(v.html, v.css, () => this.versionsOpen.set(false));
  }

  protected restore(v: Version): void {
    const t = this.editing();
    if (!t || this.busy()) return;
    this.busy.set(true);
    this.http.post<Template>(`/print-templates/${t.id}/restore`, { version: t.version, from_version: v.version }, { silent: true }).subscribe({
      next: (back) => {
        this.busy.set(false);
        this.versionsOpen.set(false);
        this.toast.success(`Version ${v.version} is back`, 'It was saved as a new version.');
        this.load();
        this.open(back);
      },
      error: (e: unknown) => {
        this.versionsOpen.set(false);
        this.fail(e);
      },
    });
  }

  protected builtin(): void {
    this.http.get<{ html: string; css: string }>('/print-templates/builtin', { doc_type: this.docType(), paper: this.paper() }, { silent: true }).subscribe({
      next: (b) => {
        this.html.set(b.html);
        this.css.set(b.css);
        this.formError.set('');
        if (!this.name().trim()) this.name.set('Our layout');
        this.preview();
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
        this.formError.set('');
        this.part.set('html');
        this.working.set(true);
        this.preview();
      },
      error: (e: unknown) => this.fail(e),
    });
  }

  protected preview(): void {
    if (this.html().trim()) this.render(this.html(), this.css());
  }

  private render(html: string, css: string, done?: () => void): void {
    this.previewing.set(true);
    this.formError.set('');
    this.http.postText('/print-templates/preview', { doc_type: this.docType(), paper: this.paper(), html, css }).subscribe({
      next: (doc) => {
        this.previewing.set(false);
        // Shown in a sandboxed frame (no scripts run), so the HTML is passed through as it is.
        this.shown.set(this.safe.bypassSecurityTrustHtml(doc));
        done?.();
      },
      error: (e: unknown) => {
        this.previewing.set(false);
        this.fail(e);
      },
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
        this.preview();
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

  protected remove(): void {
    const t = this.editing();
    if (!t) return;
    this.confirm.set(false);
    this.http.delete<void>(`/print-templates/${t.id}?version=${t.version}`, { silent: true }).subscribe({
      next: () => {
        this.clear();
        this.toast.success(`${t.name} deleted`);
        this.load();
      },
      error: (e: unknown) => this.fail(e),
    });
  }
}
