import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { ButtonComponent, CardComponent, ErrorStateComponent, FormFieldComponent, InputComponent, PageHeaderComponent } from '../../shared/ui';
import { listState } from '../../shared/util/load';
import { statusLabel } from '../../shared/util/status';
import { HrSetupApi, ImportResult, PendingPunch, parsePunchCsv } from './hr.api';

/**
 * People → Punch review: manual and out-of-area punches wait here for a supervisor, and a fingerprint
 * machine's export (CSV) is loaded here. Employees are matched by the device user id on their record.
 */
@Component({
  selector: 'erp-punches-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, RouterLink, ButtonComponent, CardComponent, ErrorStateComponent, FormFieldComponent, InputComponent, PageHeaderComponent],
  template: `
    <erp-page-header title="Punch review and import" subtitle="Approve flagged punches and load the fingerprint machine's file">
      <a erp-button routerLink="/people/attendance">Attendance</a>
    </erp-page-header>

    @if (canApprove) {
      <erp-card title="Waiting for review" [flush]="true">
        @if (list.error(); as err) {
          <erp-error-state [problem]="err" (retry)="list.reload()" />
        } @else {
          <table class="erp-table" aria-label="Punches waiting for review">
            <thead><tr><th>Employee</th><th>Time</th><th>In or out</th><th>From</th><th>Why flagged</th><th>Reason given</th><th></th></tr></thead>
            <tbody>
              @for (p of list.rows(); track p.id) {
                <tr>
                  <td><strong>{{ p.employee_name }}</strong> <span class="muted">{{ p.employee_no }}</span></td>
                  <td>{{ p.punched_at | date: 'd MMM y, HH:mm' }}</td>
                  <td>{{ p.direction ? label(p.direction) : 'Either' }}</td>
                  <td>{{ label(p.source) }}</td>
                  <td>{{ flags(p) }}</td>
                  <td>{{ p.reason }}</td>
                  <td class="act">
                    <button erp-button size="sm" variant="primary" type="button" [loading]="busy() === p.id" (click)="review(p, true)">Approve</button>
                    <button erp-button size="sm" variant="ghost" type="button" [disabled]="busy() === p.id" (click)="review(p, false)">Reject</button>
                  </td>
                </tr>
              } @empty {
                <tr><td colspan="7" class="muted">{{ list.loading() ? 'Loading...' : 'Nothing to review.' }}</td></tr>
              }
            </tbody>
          </table>
          @if (list.hasMore()) {<div class="more"><button erp-button size="sm" type="button" (click)="list.more()">Show more</button></div>}
        }
      </erp-card>
    }

    @if (canImport) {
      <erp-card title="Load a fingerprint machine file">
        <p class="muted small">One punch a line: device user id, date and time (2026-12-10 09:05), and optionally in or out. Most machines export this as CSV.</p>
        <div class="row">
          <erp-form-field label="Machine"><erp-input [(value)]="device" ariaLabel="Device id" /></erp-form-field>
          <label class="file">Choose file <input type="file" accept=".csv,.txt" (change)="readFile($event)" aria-label="Punch file" /></label>
        </div>
        <textarea [value]="text()" (input)="text.set($any($event.target).value)" rows="8" aria-label="Punches" placeholder="101,2026-12-10 09:02,in&#10;101,2026-12-10 17:31,out"></textarea>
        <div class="row">
          <span class="muted">{{ parsed().rows.length }} punches read{{ parsed().bad.length ? '; lines not read: ' + parsed().bad.slice(0, 10).join(', ') : '' }}</span>
          <button erp-button variant="primary" type="button" [disabled]="!parsed().rows.length || !device().trim()" [loading]="importing()" (click)="import()">Import punches</button>
        </div>
        @if (result(); as r) {
          <div class="note" role="status">
            {{ r.imported }} imported, {{ r.duplicates }} already there.
            @if (r.unknown_users?.length) {<br />No employee has these device ids: {{ r.unknown_users!.join(', ') }}. Set them on the employee record and load the file again.}
          </div>
        }
      </erp-card>
    }
  `,
  styles: `
    .act {
      white-space: nowrap;
      text-align: right;
      width: 1%;
    }
    .more {
      padding: var(--sp-3);
    }
    .row {
      display: flex;
      flex-wrap: wrap;
      gap: var(--sp-3);
      align-items: end;
      justify-content: space-between;
      margin: var(--sp-3) 0;
    }
    textarea {
      width: 100%;
      font-family: var(--font-mono, monospace);
      font-size: 13px;
      padding: var(--sp-2);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      background: var(--surface);
      color: var(--text);
    }
    .file {
      cursor: pointer;
      font-size: 13px;
      text-decoration: underline;
    }
    .file input {
      display: none;
    }
    .small {
      font-size: 12px;
    }
  `,
})
export class PunchesPage {
  private readonly api = inject(HrSetupApi);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);

  protected readonly canApprove = this.auth.can('hr.attendance.approve');
  protected readonly canImport = this.auth.can('hr.attendance.create');
  protected readonly label = statusLabel;
  protected readonly list = listState<PendingPunch>((c) => this.api.pendingPunches(c));
  protected readonly busy = signal<string | null>(null);
  protected readonly device = signal('MAIN-GATE');
  protected readonly text = signal('');
  protected readonly parsed = computed(() => parsePunchCsv(this.text()));
  protected readonly importing = signal(false);
  protected readonly result = signal<ImportResult | null>(null);

  constructor() {
    if (this.canApprove) this.list.reload();
  }

  protected flags(p: PendingPunch): string {
    return (p.flags ?? []).map((f) => statusLabel(f)).join(', ') || (p.source === 'manual' ? 'Entered by hand' : '');
  }

  protected review(p: PendingPunch, approve: boolean): void {
    this.busy.set(p.id);
    this.api.reviewPunch(p.id, approve, '').subscribe({
      next: () => {
        this.busy.set(null);
        this.toast.success(approve ? 'Punch approved' : 'Punch rejected', 'Compute attendance again for that day to update it.');
        this.list.reload();
      },
      error: (e: unknown) => {
        this.busy.set(null);
        this.toast.problem(toProblem(e));
      },
    });
  }

  protected readFile(ev: Event): void {
    const file = (ev.target as HTMLInputElement).files?.[0];
    if (file) void file.text().then((t) => this.text.set(t));
  }

  protected import(): void {
    this.importing.set(true);
    this.result.set(null);
    this.api.importPunches(this.device().trim(), this.parsed().rows).subscribe({
      next: (r) => {
        this.importing.set(false);
        this.result.set(r);
        this.toast.success(`${r.imported} punches imported`, 'Compute attendance for these days to see them.');
        if (this.canApprove) this.list.reload();
      },
      error: (e: unknown) => {
        this.importing.set(false);
        this.toast.problem(toProblem(e));
      },
    });
  }
}
