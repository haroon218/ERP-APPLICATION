import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import {
  ButtonComponent,
  CardComponent,
  DialogComponent,
  EmptyStateComponent,
  ErrorStateComponent,
  FormFieldComponent,
  InputComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SelectComponent,
  SkeletonComponent,
} from '../../shared/ui';
import { listState } from '../../shared/util/load';
import { statusLabel } from '../../shared/util/status';
import { submitState } from '../../shared/util/submit';
import { DEVICE_KINDS, HrSetupApi, ImportResult, PendingPunch, parsePunchCsv } from './hr.api';

/**
 * People → Punch review: manual and out-of-area punches wait here for a supervisor. A fingerprint
 * machine's export (CSV) is loaded in a drawer; employees are matched by the machine number on their
 * record. Attendance machines and door tablets are registered here too.
 */
@Component({
  selector: 'erp-punches-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DatePipe,
    ButtonComponent,
    CardComponent,
    DialogComponent,
    EmptyStateComponent,
    ErrorStateComponent,
    FormFieldComponent,
    InputComponent,
    PageHeaderComponent,
    ProblemNoteComponent,
    SelectComponent,
    SkeletonComponent,
  ],
  template: `
    <erp-page-header title="Punch review" subtitle="Punches entered by hand or away from the branch count only after approval" back="/people/attendance" backLabel="Attendance">
      @if (canDevice) {
        <button erp-button type="button" (click)="openDevice()">Add machine</button>
      }
      @if (canImport) {
        <button erp-button variant="primary" type="button" (click)="openImport()">Load machine file</button>
      }
    </erp-page-header>

    <erp-card [flush]="true">
      @if (!canApprove) {
        <erp-empty-state title="Reviewing needs another role" message="You can load machine files here. Someone who may approve attendance reviews the flagged punches." />
      } @else if (list.error(); as err) {
        <erp-error-state [problem]="err" (retry)="list.reload()" />
      } @else if (list.loading() && !list.rows().length) {
        <div class="pad"><erp-skeleton [lines]="5" height="28px" /></div>
      } @else if (!list.rows().length) {
        <erp-empty-state title="Nothing to review" message="Punches entered by hand and punches away from the branch appear here." />
      } @else {
        <div class="toolbar">
          <strong>{{ list.rows().length }}{{ list.hasMore() ? '+' : '' }} waiting</strong>
          <span class="muted">Work out the days again in Attendance after reviewing.</span>
        </div>
        <div class="scroll">
          <table class="erp-table" aria-label="Punches waiting for review">
            <thead><tr><th>Employee</th><th>Time</th><th>In or out</th><th>Why it waits</th><th>Reason given</th><th><span class="sr-only">Actions</span></th></tr></thead>
            <tbody>
              @for (p of list.rows(); track p.id) {
                <tr>
                  <td class="nowrap"><strong>{{ p.employee_name }}</strong><br /><span class="muted">{{ p.employee_no }}</span></td>
                  <td class="nowrap">{{ p.punched_at | date: 'EEE d MMM y, HH:mm' }}</td>
                  <td>{{ p.direction ? label(p.direction) : 'Either' }}</td>
                  <td>{{ flags(p) }}</td>
                  <td>{{ p.reason }}</td>
                  <td class="act">
                    <button erp-button size="sm" type="button" [disabled]="busy() === p.id" (click)="reject(p)">Reject</button>
                    <button erp-button size="sm" variant="primary" type="button" [loading]="busy() === p.id" (click)="review(p, true, '')">Approve</button>
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
        @if (list.hasMore()) {
          <div class="pad"><button erp-button size="sm" type="button" [loading]="list.loading()" (click)="list.more()">Show more</button></div>
        }
      }
    </erp-card>

    <erp-dialog title="Reject this punch?" [visible]="!!rejecting()" (visibleChange)="$event || rejecting.set(null)">
      <div class="doc-stack">
        <p>{{ rejecting()?.employee_name }}, {{ rejecting()?.punched_at | date: 'd MMM y, HH:mm' }}. The punch stays on record but does not count.</p>
        <erp-form-field label="Comment"><erp-input [(value)]="comment" ariaLabel="Comment" /></erp-form-field>
      </div>
      <ng-container dialog-footer>
        <button erp-button type="button" (click)="rejecting.set(null)">Go back</button>
        <button erp-button variant="danger" type="button" [loading]="!!busy()" (click)="review(rejecting()!, false, comment())">Reject punch</button>
      </ng-container>
    </erp-dialog>

    <erp-dialog title="Load a machine file" [side]="true" [(visible)]="importOpen" width="560px">
      <div class="doc-stack">
        <p class="muted">One punch a line: number on the machine, date and time (2026-12-10 09:05), and in or out if the machine gives it. Most machines export this as CSV.</p>
        <erp-problem-note [problem]="importing.problem()" />
        <erp-form-field label="Machine" [required]="true" hint="The same id each time, so a file loaded twice adds nothing.">
          <erp-input [(value)]="device" ariaLabel="Device id" />
        </erp-form-field>
        <div>
          <button erp-button type="button" (click)="file.click()">Choose file</button>
          <input #file type="file" hidden accept=".csv,.txt" (change)="readFile(file)" aria-label="Punch file" />
        </div>
        <textarea [value]="text()" (input)="text.set($any($event.target).value)" rows="12" aria-label="Punches" placeholder="101,2026-12-10 09:02,in&#10;101,2026-12-10 17:31,out"></textarea>
        <div class="muted" role="status">{{ parsed().rows.length }} punches read</div>
        @if (parsed().bad.length) {
          <div class="note note-warning">These lines could not be read: {{ parsed().bad.slice(0, 10).join(', ') }}{{ parsed().bad.length > 10 ? ' and more' : '' }}.</div>
        }
        @if (result(); as r) {
          <div class="note note-info" role="status">
            {{ r.imported }} added, {{ r.duplicates }} already there.
            @if (r.unknown_users?.length) {
              <span>No employee has these machine numbers: {{ r.unknown_users!.join(', ') }}. Set them on the employee record and load the file again.</span>
            }
          </div>
        }
      </div>
      <ng-container dialog-footer>
        <button erp-button type="button" (click)="importOpen.set(false)">Close</button>
        <button erp-button variant="primary" type="button" [disabled]="!parsed().rows.length || !device().trim()" [loading]="importing.saving()" (click)="import()">Add punches</button>
      </ng-container>
    </erp-dialog>

    <erp-dialog title="Add an attendance machine" [side]="true" [(visible)]="deviceOpen" width="440px">
      <div class="doc-stack">
        <p class="muted">Registers a machine for a branch. Saving the same id again changes its name, kind or branch.</p>
        <erp-problem-note [problem]="deviceSubmit.problem()" />
        <erp-form-field label="Name" [required]="true" [error]="deviceSubmit.errors()['name']"><erp-input [(value)]="dName" placeholder="Main gate" ariaLabel="Machine name" /></erp-form-field>
        <erp-form-field label="Machine id" [required]="true" hint="The serial number or id the machine sends." [error]="deviceSubmit.errors()['device_id']"><erp-input [(value)]="dId" ariaLabel="Machine id" /></erp-form-field>
        <erp-form-field label="Kind"><erp-select [options]="kinds" [(value)]="dKind" ariaLabel="Kind" /></erp-form-field>
        <erp-form-field label="Branch" [required]="true" [error]="deviceSubmit.errors()['branch_id']"><erp-select [options]="branches()" [(value)]="dBranch" ariaLabel="Machine branch" /></erp-form-field>
      </div>
      <ng-container dialog-footer>
        <button erp-button type="button" (click)="deviceOpen.set(false)">Cancel</button>
        <button erp-button variant="primary" type="button" [loading]="deviceSubmit.saving()" (click)="saveDevice()">Save machine</button>
      </ng-container>
    </erp-dialog>
  `,
  styles: `
    .pad {
      padding: var(--sp-4);
    }
    .scroll {
      overflow-x: auto;
    }
    .nowrap,
    .act {
      white-space: nowrap;
    }
    .act {
      text-align: end;
      width: 1%;
    }
    .act button + button {
      margin-inline-start: 6px;
    }
    textarea {
      width: 100%;
      box-sizing: border-box;
      font-family: ui-monospace, monospace;
      font-size: 13px;
      padding: var(--sp-2);
      border: 1px solid var(--border-strong);
      border-radius: var(--r-md);
      background: var(--surface);
      color: var(--text);
    }
    p {
      margin: 0;
    }
  `,
})
export class PunchesPage {
  private readonly api = inject(HrSetupApi);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);
  private readonly ctx = inject(ContextStore);

  protected readonly canApprove = this.auth.can('hr.attendance.approve');
  protected readonly canImport = this.auth.can('hr.attendance.create');
  protected readonly canDevice = this.auth.can('hr.attendance.edit');
  protected readonly label = statusLabel;
  protected readonly kinds = DEVICE_KINDS;
  protected readonly branches = computed(() => this.ctx.branches().map((b) => ({ value: b.id, label: b.name })));
  protected readonly list = listState<PendingPunch>((c) => this.api.pendingPunches(c));
  protected readonly busy = signal<string | null>(null);
  protected readonly rejecting = signal<PendingPunch | null>(null);
  protected readonly comment = signal('');

  protected readonly importOpen = signal(false);
  protected readonly device = signal('MAIN-GATE');
  protected readonly text = signal('');
  protected readonly parsed = computed(() => parsePunchCsv(this.text()));
  protected readonly importing = submitState();
  protected readonly result = signal<ImportResult | null>(null);

  protected readonly deviceOpen = signal(false);
  protected readonly dName = signal('');
  protected readonly dId = signal('');
  protected readonly dKind = signal<string | null>('biometric');
  protected readonly dBranch = signal<string | null>(null);
  protected readonly deviceSubmit = submitState();

  constructor() {
    if (this.canApprove) this.list.reload();
  }

  protected flags(p: PendingPunch): string {
    return (p.flags ?? []).map((f) => statusLabel(f)).join(', ') || (p.source === 'manual' ? 'Entered by hand' : statusLabel(p.source));
  }

  protected reject(p: PendingPunch): void {
    this.comment.set('');
    this.rejecting.set(p);
  }

  protected review(p: PendingPunch, approve: boolean, comment: string): void {
    this.busy.set(p.id);
    this.api.reviewPunch(p.id, approve, comment.trim()).subscribe({
      next: () => {
        this.busy.set(null);
        this.rejecting.set(null);
        this.toast.success(approve ? 'Punch approved' : 'Punch rejected');
        this.list.reload();
      },
      error: (e: unknown) => {
        this.busy.set(null);
        this.rejecting.set(null);
        this.toast.problem(toProblem(e));
      },
    });
  }

  protected openImport(): void {
    this.importing.reset();
    this.result.set(null);
    this.text.set('');
    this.importOpen.set(true);
  }

  protected readFile(el: HTMLInputElement): void {
    const file = el.files?.[0];
    el.value = '';
    if (file) void file.text().then((t) => this.text.set(t));
  }

  protected import(): void {
    this.result.set(null);
    this.importing.run(
      () => this.api.importPunches(this.device().trim(), this.parsed().rows),
      (r) => {
        this.result.set(r);
        this.toast.success(`${r.imported} punches added`, 'Work out these days in Attendance to see them.');
        if (this.canApprove) this.list.reload();
      },
    );
  }

  protected openDevice(): void {
    this.deviceSubmit.reset();
    this.dName.set('');
    this.dId.set('');
    this.dBranch.set(this.ctx.branchId() ?? this.branches()[0]?.value ?? null);
    this.deviceOpen.set(true);
  }

  protected saveDevice(): void {
    const errors: Record<string, string> = {};
    if (!this.dName().trim()) errors['name'] = 'Enter a name.';
    if (!this.dId().trim()) errors['device_id'] = 'Enter the machine id.';
    if (!this.dBranch()) errors['branch_id'] = 'Choose the branch.';
    if (!this.deviceSubmit.check(errors)) return;
    const body = { name: this.dName().trim(), device_id: this.dId().trim(), kind: this.dKind() ?? 'biometric', branch_id: this.dBranch()! };
    this.deviceSubmit.run(
      () => this.api.saveDevice(body),
      () => {
        this.deviceOpen.set(false);
        this.device.set(body.device_id);
        this.toast.success(`${body.name} saved`);
      },
    );
  }
}
