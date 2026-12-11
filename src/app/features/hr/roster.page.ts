import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { catchError, forkJoin, of } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { newIdempotencyKey } from '../../core/http/interceptors';
import { translator } from '../../core/i18n/translator';
import { ToastService } from '../../core/notify/toast.service';
import {
  ButtonComponent,
  CardComponent,
  EmptyStateComponent,
  ErrorStateComponent,
  InputComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SkeletonComponent,
} from '../../shared/ui';
import { Employee, Holiday, LeaveRequestRow, RosterApi, Shift } from './hr.api';
import {
  CellValue,
  Cells,
  Conflict,
  OFF,
  addDays,
  cellConflicts,
  cellKey,
  copyWeek,
  defaultFor,
  onLeave,
  rosterCells,
  rosterChanges,
  weekDates,
  weekStart,
  weekday,
} from './roster';

const today = (): string => new Date().toISOString().slice(0, 10);

/**
 * Roster planner: employees × the seven days of a week. Each cell takes a shift from the shifts
 * master or a day off; conflicts (leave that day, a shift running into the next) are highlighted.
 * Saves the changed days through POST /hr/rosters. Text from the `roster` scope.
 */
@Component({
  selector: 'erp-roster-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, ButtonComponent, CardComponent, EmptyStateComponent, ErrorStateComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent, SkeletonComponent],
  template: `
    <erp-page-header [title]="'roster.title' | transloco" [subtitle]="'roster.subtitle' | transloco">
      <button erp-button type="button" (click)="move(-7)" [attr.aria-label]="'roster.prevWeek' | transloco">‹</button>
      <erp-input type="date" [value]="start()" (valueChange)="goTo($event)" [ariaLabel]="'roster.week' | transloco" />
      <button erp-button type="button" (click)="goTo(today())">{{ 'roster.thisWeek' | transloco }}</button>
      <button erp-button type="button" (click)="move(7)" [attr.aria-label]="'roster.nextWeek' | transloco">›</button>
      @if (canEdit) {
        <button erp-button type="button" [loading]="copying()" [disabled]="!employees().length" (click)="copyPrevious()">{{ 'roster.copyPrev' | transloco }}</button>
        <button erp-button variant="primary" type="button" [loading]="saving()" [disabled]="!changes().entries.length" (click)="save()">
          {{ 'roster.save' | transloco: { n: changes().entries.length } }}
        </button>
      }
    </erp-page-header>

    <div class="doc-stack">
      <erp-problem-note [problem]="actionError()" />
      @if (weekError(); as p) {
        <p class="note" role="status">{{ 'roster.rosterUnavailable' | transloco }} ({{ p.title }})</p>
      }
      @if (changes().cleared) {
        <p class="note" role="status">{{ 'roster.clearedNotSent' | transloco: { n: changes().cleared } }}</p>
      }

      <erp-card [flush]="true">
        <div class="bar">
          <erp-input type="search" [(value)]="search" (enter)="loadMasters()" [placeholder]="'roster.search' | transloco" [ariaLabel]="'roster.search' | transloco" />
          <span class="legend">
            <span class="sw leave"></span>{{ 'roster.conflict.leave' | transloco }}
            <span class="sw overlap"></span>{{ 'roster.conflict.overlap' | transloco }}
            <span class="sw dirty"></span>{{ 'roster.unsaved' | transloco }}
          </span>
          @if (conflictCount()) {
            <strong class="bad">{{ 'roster.conflicts' | transloco: { n: conflictCount() } }}</strong>
          }
        </div>

        @if (masterError(); as p) {
          <erp-error-state [problem]="p" (retry)="loadMasters()" />
        } @else if (loading()) {
          <div class="pad"><erp-skeleton [lines]="6" height="28px" /></div>
        } @else if (!employees().length) {
          <erp-empty-state icon="🗓️" [title]="'roster.noEmployees' | transloco" [message]="'roster.noEmployeesHint' | transloco" />
        } @else {
          @if (!shifts().length) {
            <p class="note">{{ 'roster.noShifts' | transloco }}</p>
          }
          <div class="scroll">
            <table class="erp-table grid">
              <thead>
                <tr>
                  <th scope="col">{{ 'roster.employee' | transloco }}</th>
                  @for (d of dates(); track d) {
                    <th scope="col" [class.hol]="holidayOn(d)" [attr.title]="holidayOn(d)?.name ?? null">
                      {{ 'roster.day.' + dow(d) | transloco }}<br /><span class="muted">{{ d.slice(5) }}</span>
                      @if (holidayOn(d); as h) {
                        <br /><span class="hol-name">{{ h.name }}</span>
                      }
                    </th>
                  }
                </tr>
              </thead>
              <tbody>
                @for (e of employees(); track e.id) {
                  <tr>
                    <th scope="row">{{ e.name }} <span class="muted">{{ e.employee_no }}</span></th>
                    @for (d of dates(); track d) {
                      @let c = conflictsOf(e.id, d);
                      <td [class.leave]="c.includes('leave')" [class.overlap]="c.includes('overlap')" [class.dirty]="isDirty(e.id, d)" [attr.title]="conflictText(c, e.id, d)">
                        <select
                          class="cell"
                          [attr.aria-label]="e.name + ' ' + d"
                          [disabled]="!canEdit"
                          [value]="value(e.id, d)"
                          (change)="set(e.id, d, $any($event.target).value)"
                        >
                          <option value="" [selected]="value(e.id, d) === ''">{{ defaultLabel(e, d) }}</option>
                          <option [value]="OFF" [selected]="value(e.id, d) === OFF">{{ 'roster.off' | transloco }}</option>
                          @for (s of shifts(); track s.id) {
                            <option [value]="s.id" [selected]="value(e.id, d) === s.id">{{ s.code }} {{ s.start_time }}–{{ s.end_time }}</option>
                          }
                        </select>
                        @if (leaveOn(e.id, d)) {
                          <span class="tag">{{ 'roster.onLeave' | transloco }}</span>
                        }
                      </td>
                    }
                  </tr>
                }
              </tbody>
            </table>
          </div>
        }
      </erp-card>
    </div>
  `,
  styles: `
    .bar {
      display: flex;
      flex-wrap: wrap;
      gap: var(--sp-3);
      align-items: center;
      padding: var(--sp-3);
    }
    .legend {
      display: inline-flex;
      gap: var(--sp-2);
      align-items: center;
      font-size: 12px;
    }
    .sw {
      display: inline-block;
      width: 12px;
      height: 12px;
      border-radius: 3px;
      margin-inline-start: var(--sp-2);
    }
    .sw.leave,
    td.leave {
      background: color-mix(in srgb, var(--warning, #b7791f) 22%, var(--surface));
    }
    .sw.overlap,
    td.overlap {
      background: color-mix(in srgb, var(--danger) 20%, var(--surface));
    }
    .sw.dirty {
      outline: 2px solid var(--brand-500);
    }
    td.dirty .cell {
      border-color: var(--brand-500);
      font-weight: 600;
    }
    .bad {
      color: var(--danger);
    }
    .scroll {
      overflow: auto;
    }
    .grid th[scope='row'] {
      position: sticky;
      inset-inline-start: 0;
      background: var(--surface);
      white-space: nowrap;
      text-align: start;
    }
    .grid td {
      padding: 4px;
      min-width: 120px;
      vertical-align: top;
    }
    .cell {
      width: 100%;
      height: 32px;
      border: 1px solid var(--border);
      border-radius: var(--r-md, 6px);
      background: var(--surface);
      color: var(--text);
      font: inherit;
      font-size: 13px;
    }
    .tag {
      display: inline-block;
      margin-top: 2px;
      font-size: 11px;
      font-weight: 600;
    }
    th.hol {
      background: var(--brand-50, var(--surface-2));
    }
    .hol-name {
      font-size: 11px;
      font-weight: 400;
    }
    .note {
      margin: 0;
      padding: var(--sp-3);
      font-size: 13px;
    }
    .pad {
      padding: var(--sp-4);
    }
  `,
})
export class RosterPage {
  private readonly api = inject(RosterApi);
  private readonly toast = inject(ToastService);
  private readonly t = translator('roster');
  protected readonly canEdit = inject(AuthStore).can('hr.roster.edit');
  protected readonly OFF = OFF;
  protected readonly today = today;
  protected readonly dow = weekday;

  protected readonly start = signal(weekStart(today()));
  protected readonly dates = computed(() => weekDates(this.start()));
  protected readonly search = signal('');

  protected readonly employees = signal<Employee[]>([]);
  protected readonly shifts = signal<Shift[]>([]);
  protected readonly shiftById = computed(() => new Map(this.shifts().map((s) => [s.id, s])));
  protected readonly leave = signal<LeaveRequestRow[]>([]);
  protected readonly holidays = signal<Holiday[]>([]);
  /** As saved on the server, and as edited on screen. */
  protected readonly saved = signal<Cells>(new Map());
  protected readonly cells = signal<Cells>(new Map());

  protected readonly loading = signal(true);
  protected readonly masterError = signal<ProblemDetails | null>(null);
  protected readonly weekError = signal<ProblemDetails | null>(null);
  protected readonly actionError = signal<ProblemDetails | null>(null);
  protected readonly saving = signal(false);
  protected readonly copying = signal(false);
  private saveKey = newIdempotencyKey();

  protected readonly changes = computed(() => rosterChanges(this.cells(), this.saved()));
  protected readonly conflicts = computed(() => {
    const out = new Map<string, Conflict[]>();
    const cells = this.cells();
    const shifts = this.shiftById();
    const leave = this.leave();
    for (const e of this.employees()) {
      for (const d of this.dates()) {
        const c = cellConflicts(e.id, d, cells, shifts, leave);
        if (c.length) out.set(cellKey(e.id, d), c);
      }
    }
    return out;
  });
  protected readonly conflictCount = computed(() => this.conflicts().size);

  constructor() {
    this.loadMasters();
    effect(() => {
      const dates = this.dates();
      untracked(() => this.loadWeek(dates[0], dates[6]));
    });
  }

  protected loadMasters(): void {
    this.loading.set(true);
    this.masterError.set(null);
    forkJoin({ employees: this.api.employees(this.search().trim()), shifts: this.api.shifts() }).subscribe({
      next: ({ employees, shifts }) => {
        this.employees.set(employees.filter((e) => e.status !== 'exited' && e.status !== 'inactive'));
        this.shifts.set(shifts);
        this.loading.set(false);
      },
      error: (e: unknown) => {
        this.loading.set(false);
        this.masterError.set(toProblem(e));
      },
    });
  }

  /** Saved roster, leave and holidays of the week. A roster read that fails leaves the grid empty but usable. */
  private loadWeek(from: string, to: string): void {
    this.weekError.set(null);
    forkJoin({
      roster: this.api.roster(from, to).pipe(
        catchError((e: unknown) => {
          this.weekError.set(toProblem(e));
          return of([]);
        }),
      ),
      leave: this.api.leave(from, to).pipe(catchError(() => of([]))),
      holidays: this.api.holidays(from, to).pipe(catchError(() => of([]))),
    }).subscribe(({ roster, leave, holidays }) => {
      const cells = rosterCells(roster);
      this.saved.set(cells);
      this.cells.set(new Map(cells));
      this.leave.set(leave);
      this.holidays.set(holidays);
      this.saveKey = newIdempotencyKey();
    });
  }

  protected goTo(date: string): void {
    if (date) this.start.set(weekStart(date));
  }

  protected move(days: number): void {
    this.start.update((s) => addDays(s, days));
  }

  protected value(employeeId: string, date: string): CellValue {
    return this.cells().get(cellKey(employeeId, date)) ?? '';
  }

  protected set(employeeId: string, date: string, v: CellValue): void {
    this.cells.update((m) => new Map(m).set(cellKey(employeeId, date), v));
    this.saveKey = newIdempotencyKey();
  }

  protected isDirty(employeeId: string, date: string): boolean {
    const k = cellKey(employeeId, date);
    return (this.cells().get(k) ?? '') !== (this.saved().get(k) ?? '');
  }

  protected conflictsOf(employeeId: string, date: string): Conflict[] {
    return this.conflicts().get(cellKey(employeeId, date)) ?? [];
  }

  protected leaveOn(employeeId: string, date: string): boolean {
    return !!onLeave(this.leave(), employeeId, date);
  }

  protected holidayOn(date: string): Holiday | null {
    return this.holidays().find((h) => h.holiday_date.slice(0, 10) === date) ?? null;
  }

  protected conflictText(c: Conflict[], employeeId: string, date: string): string | null {
    if (!c.length) return null;
    const t = this.t();
    const l = onLeave(this.leave(), employeeId, date);
    return c.map((x) => (x === 'leave' ? t('roster.conflict.leaveDetail', { type: l?.leave_type_code ?? '' }) : t('roster.conflict.overlapDetail'))).join(' · ');
  }

  /** Label of the "not planned" option: what attendance falls back to. */
  protected defaultLabel(e: Employee, date: string): string {
    const t = this.t();
    const d = defaultFor(e, date);
    if (d === OFF) return t('roster.defaultOff');
    const s = this.shiftById().get(d);
    return s ? t('roster.defaultShift', { code: s.code }) : t('roster.notPlanned');
  }

  protected copyPrevious(): void {
    const prevStart = addDays(this.start(), -7);
    const prevDates = weekDates(prevStart);
    this.copying.set(true);
    this.actionError.set(null);
    this.api.roster(prevDates[0], prevDates[6]).subscribe({
      next: (rows) => {
        this.copying.set(false);
        const prev = rosterCells(rows);
        if (!prev.size) {
          this.toast.info(this.t()('roster.prevEmpty'));
          return;
        }
        this.cells.set(copyWeek(prev, prevDates, this.dates(), this.employees().map((e) => e.id), this.cells()));
        this.saveKey = newIdempotencyKey();
        this.toast.success(this.t()('roster.copied'));
      },
      error: (e: unknown) => {
        this.copying.set(false);
        this.actionError.set(toProblem(e));
      },
    });
  }

  protected save(): void {
    const { entries } = this.changes();
    if (!entries.length || this.saving()) return;
    this.saving.set(true);
    this.actionError.set(null);
    this.api.saveRoster(entries, this.saveKey).subscribe({
      next: () => {
        this.saving.set(false);
        // What was sent is now saved; a cleared cell keeps its saved value.
        const next = new Map(this.saved());
        for (const [k, v] of this.cells()) if (v) next.set(k, v);
        this.saved.set(next);
        this.cells.set(new Map(next));
        this.saveKey = newIdempotencyKey();
        this.toast.success(this.t()('roster.saved', { n: entries.length }));
      },
      error: (e: unknown) => {
        this.saving.set(false);
        this.actionError.set(toProblem(e));
      },
    });
  }
}
