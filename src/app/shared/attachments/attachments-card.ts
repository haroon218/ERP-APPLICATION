import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, Injectable, effect, inject, input, signal } from '@angular/core';
import { Observable, map } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ApiClient } from '../../core/http/api-client';
import { ToastService } from '../../core/notify/toast.service';
import { ButtonComponent, CardComponent, DialogComponent, IconComponent, ProblemNoteComponent, SkeletonComponent } from '../ui';
import { loadState } from '../util/load';

/** GET /attachments row (core.Attachment). */
export interface Attachment {
  id: string;
  file_name: string;
  content_type: string;
  size_bytes: number;
  note?: string | null;
  created_by_name?: string | null;
  created_at: string;
}

/** The server's upload limit (core.DefaultMaxUploadBytes). */
export const MAX_FILE_BYTES = 20 * 1024 * 1024;

/** 1536 → "1.5 KB". */
export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  return kb < 1024 ? `${kb.toFixed(kb < 10 ? 1 : 0)} KB` : `${(kb / 1024).toFixed(1)} MB`;
}

@Injectable({ providedIn: 'root' })
export class AttachmentsApi {
  private readonly api = inject(ApiClient);

  list(entity: string, entityId: string): Observable<Attachment[]> {
    return this.api.list<Attachment>('/attachments', { entity, entity_id: entityId, limit: 200 }, { silent: true }).pipe(map((p) => p.data));
  }
  upload(entity: string, entityId: string, file: File): Observable<Attachment> {
    const form = new FormData();
    form.append('file', file, file.name);
    return this.api.post<Attachment>(`/attachments?entity=${encodeURIComponent(entity)}&entity_id=${encodeURIComponent(entityId)}`, form, { silent: true });
  }
  /** A signed address that opens the file for a short time. */
  link(id: string): Observable<{ url: string }> {
    return this.api.get<{ url: string }>(`/attachments/${id}/link`, undefined, { silent: true });
  }
  remove(id: string): Observable<void> {
    return this.api.delete<void>(`/attachments/${id}`, { silent: true });
  }
}

/**
 * Files kept with a record: `<erp-attachments-card entity="hr.employee" [entityId]="id()" [canAdd]="canEdit" />`.
 * The entity is the record's permission prefix: files need its .view to open and its .edit to add.
 */
@Component({
  selector: 'erp-attachments-card',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, ButtonComponent, CardComponent, DialogComponent, IconComponent, ProblemNoteComponent, SkeletonComponent],
  template: `
    <erp-card title="Files" [flush]="true">
      <ng-container card-actions>
        @if (canAdd()) {
          <button erp-button size="sm" type="button" [loading]="uploading()" (click)="file.click()">Add file</button>
          <input #file type="file" hidden aria-label="File to add" (change)="pick(file)" />
        }
      </ng-container>
      @if (problem() ?? files.error(); as p) {
        <div class="pad"><erp-problem-note [problem]="p" /></div>
      }
      @if (files.loading() && !files.data()) {
        <div class="pad"><erp-skeleton [lines]="2" /></div>
      } @else {
        <ul class="rows">
          @for (a of files.data() ?? []; track a.id) {
            <li>
              <erp-icon name="file" [size]="16" />
              <button type="button" class="name" (click)="open(a)">
                <span>{{ a.file_name }}</span>
                <small class="muted">{{ size(a.size_bytes) }} · {{ a.created_at | date: 'd MMM y' }}{{ a.created_by_name ? ' · ' + a.created_by_name : '' }}</small>
              </button>
              @if (canDelete) {
                <button erp-button size="sm" variant="ghost" type="button" [attr.aria-label]="'Delete ' + a.file_name" (click)="removing.set(a)"><erp-icon name="trash" [size]="15" /></button>
              }
            </li>
          } @empty {
            <li class="muted">{{ canAdd() ? 'No files yet. Add contracts, letters or scans, up to 20 MB each.' : 'No files.' }}</li>
          }
        </ul>
      }
    </erp-card>
    <erp-dialog title="Delete this file?" [visible]="!!removing()" (visibleChange)="$event || removing.set(null)">
      <p>{{ removing()?.file_name }} is removed for everyone. This cannot be undone.</p>
      <ng-container dialog-footer>
        <button erp-button type="button" (click)="removing.set(null)">Keep it</button>
        <button erp-button variant="danger" type="button" (click)="remove()">Delete file</button>
      </ng-container>
    </erp-dialog>
  `,
  styles: `
    .pad {
      padding: var(--sp-3) var(--sp-4);
    }
    .name {
      display: grid;
      flex: 1;
      min-width: 0;
      padding: 0;
      border: 0;
      background: none;
      font: inherit;
      color: inherit;
      text-align: start;
      cursor: pointer;
    }
    .name span {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-weight: 550;
    }
    .name:hover span {
      text-decoration: underline;
    }
  `,
})
export class AttachmentsCardComponent {
  private readonly api = inject(AttachmentsApi);
  private readonly toast = inject(ToastService);
  readonly entity = input.required<string>();
  readonly entityId = input.required<string>();
  readonly canAdd = input(false);
  protected readonly canDelete = inject(AuthStore).can('core.attachment.delete');
  protected readonly size = fileSize;
  protected readonly files = loadState<Attachment[]>();
  protected readonly uploading = signal(false);
  protected readonly removing = signal<Attachment | null>(null);
  protected readonly problem = signal<ProblemDetails | null>(null);

  constructor() {
    effect(() => {
      if (this.entityId()) this.load();
    });
  }

  private load(): void {
    this.files.run(this.api.list(this.entity(), this.entityId()));
  }

  protected pick(el: HTMLInputElement): void {
    const file = el.files?.[0];
    el.value = '';
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) {
      this.toast.warning('File too large', 'The limit is 20 MB.');
      return;
    }
    this.problem.set(null);
    this.uploading.set(true);
    this.api.upload(this.entity(), this.entityId(), file).subscribe({
      next: () => {
        this.uploading.set(false);
        this.toast.success(`${file.name} added`);
        this.load();
      },
      error: (e: unknown) => {
        this.uploading.set(false);
        this.problem.set(toProblem(e));
      },
    });
  }

  protected open(a: Attachment): void {
    this.problem.set(null);
    // Opened at once, so the browser does not block it as a pop-up; the address follows.
    const tab = window.open('', '_blank');
    this.api.link(a.id).subscribe({
      next: (l) => {
        if (tab) {
          tab.opener = null;
          tab.location.href = l.url;
        }
      },
      error: (e: unknown) => {
        tab?.close();
        this.problem.set(toProblem(e));
      },
    });
  }

  protected remove(): void {
    const a = this.removing();
    this.removing.set(null);
    if (!a) return;
    this.api.remove(a.id).subscribe({
      next: () => {
        this.toast.success(`${a.file_name} deleted`);
        this.load();
      },
      error: (e: unknown) => this.problem.set(toProblem(e)),
    });
  }
}
