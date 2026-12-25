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
  DecimalInputComponent,
  DialogComponent,
  EmptyStateComponent,
  ErrorStateComponent,
  FormFieldComponent,
  IconComponent,
  InputComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SelectComponent,
  SkeletonComponent,
} from '../../shared/ui';
import { submitState } from '../../shared/util/submit';
import { Employee, Holiday, LeaveRequestRow, RosterApi, Shift } from './hr.api';
import {
  CellValue,
  Cells,
  Conflict,
  OFF,
  RotationStep,
  addDays,
  cellConflicts,
  cellKey,
  copyWeek,
  defaultFor,
  onLeave,
  rosterCells,
  rosterChanges,
  rotationPattern,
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
  imports: [
    TranslocoPipe,
    ButtonComponent,
    CardComponent,
    DecimalInputComponent,
    DialogComponent,
    EmptyStateComponent,
    ErrorStateComponent,
    FormFieldComponent,
    IconComponent,
    InputComponent,
    PageHeaderComponent,
    ProblemNoteComponent,
    SelectComponent,
    SkeletonComponent,
  ],
  template: `
    <erp-page-header [title]="'roster.title' | transloco" [subtitle]="'roster.subtitle' | transloco">
      @if (canEdit) {
        <button erp-button type="button" [disabled]="!employees().length" (click)="openRotation()">{{ 'roster.rotation.open' | transloco }}</button>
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
        <div class="toolbar">
          <div class="week">
            <button erp-button variant="ghost" type="button" (click)="move(-7)" [attr.aria-label]="'roster.prevWeek' | transloco"><erp-icon class="flip" name="left" [size]="16" /></button>
            <erp-input type="date" [value]="start()" (valueChange)="goTo($event)" [ariaLabel]="'roster.week' | transloco" />
            <button erp-button variant="ghost" type="button" (click)="move(7)" [attr.aria-label]="'roster.nextWeek' | transloco"><erp-icon class="flip" name="right" [size]="16" /></button>
          </div>
          <button erp-button type="button" (click)="goTo(today())">{{ 'roster.thisWeek' | transloco }}</button>
          <erp-input class="search" type="search" [(value)]="search" (enter)="loadMasters()" [placeholder]="'roster.search' | transloco" [ariaLabel]="'roster.search' | transloco" />
          <span class="legend end">
            <span class="key leave"></span>{{ 'roster.conflict.leave' | transloco }}
            <span class="key overlap"></span>{{ 'roster.conflict.overlap' | transloco }}
            <span class="key dirty"></span>{{ 'roster.unsaved' | transloco }}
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
          <erp-empty-state [title]="'roster.noEmployees' | transloco" [message]="'roster.noEmployeesHint' | transloco" />
        } @else {
          @if (!shifts().length) {
            <p class="note">{{ 'roster.noShifts' | transloco }}</p>
          }
          <div class="scroll">
            <table class="erp-table plan">
              <thead>
                <tr>
                  <th scope="col">{{ 'roster.employee' | transloco }}</th>
                  @for (d of dates(); track d) {
                    <th scope="col" [class.today]="d === today()" [class.hol]="holidayOn(d)" [attr.title]="holidayOn(d)?.name ?? null">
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

    <erp-dialog [title]="'roster.rotation.title' | transloco" [side]="true" [(visible)]="rotOpen" width="500px">
      <div class="doc-stack">
        <span class="muted">{{ 'roster.rotation.help' | transloco }}</span>
        <erp-problem-note [problem]="rotation.problem()" />
        <div class="doc-head">
          <erp-form-field [label]="'roster.rotation.from' | transloco" [error]="rotation.errors()['range']"><erp-input type="date" [(value)]="rotFrom" [ariaLabel]="'roster.rotation.from' | transloco" /></erp-form-field>
          <erp-form-field [label]="'roster.rotation.to' | transloco"><erp-input type="date" [(value)]="rotTo" [ariaLabel]="'roster.rotation.to' | transloco" /></erp-form-field>
        </div>
        <div class="steps">
          <strong>{{ 'roster.rotation.pattern' | transloco }}</strong>
          @for (s of rotSteps(); track $index; let i = $index) {
            <div class="step">
              <erp-select [options]="stepOptions()" [value]="s.shift" (valueChange)="setStep(i, { shift: $event ?? OFF })" [ariaLabel]="('roster.rotation.pattern' | transloco) + ' ' + (i + 1)" />
              <erp-decimal-input [precision]="0" [value]="'' + s.days" (valueChange)="setStep(i, { days: +$event })" [ariaLabel]="('roster.rotation.days' | transloco) + ' ' + (i + 1)" />
              <span class="muted">{{ 'roster.rotation.days' | transloco }}</span>
              <button erp-button size="sm" variant="ghost" type="button" [disabled]="rotSteps().length < 2" (click)="removeStep(i)" [attr.aria-label]="'roster.rotation.removeStep' | transloco"><erp-icon name="trash" [size]="15" /></button>
            </div>
          }
          <div><button erp-button size="sm" type="button" (click)="addStep()">{{ 'roster.rotation.addStep' | transloco }}</button></div>
          <span class="muted">{{ 'roster.rotation.cycle' | transloco: { n: pattern().length } }}</span>
          @if (rotation.errors()['pattern']; as e) {<span class="bad" role="alert">{{ e }}</span>}
        </div>
        <div class="who" role="group" [attr.aria-label]="'roster.rotation.who' | transloco">
          <label><input type="checkbox" [checked]="rotWho().size === employees().length" (change)="allWho($any($event.target).checked)" /> <strong>{{ 'roster.rotation.all' | transloco: { n: employees().length } }}</strong></label>
          @for (e of employees(); track e.id) {
            <label><input type="checkbox" [checked]="rotWho().has(e.id)" (change)="toggleWho(e.id)" /> {{ e.name }} <span class="muted">{{ e.employee_no }}</span></label>
          }
        </div>
        @if (rotation.errors()['who']; as e) {<span class="bad" role="alert">{{ e }}</span>}
      </div>
      <ng-container dialog-footer>
        <button erp-button type="button" (click)="rotOpen.set(false)">{{ 'roster.rotation.cancel' | transloco }}</button>
        <button erp-button variant="primary" type="button" [loading]="rotation.saving()" (click)="planRotation()">{{ 'roster.rotation.run' | transloco }}</button>
      </ng-container>
    </erp-dialog>
  `,
  styles: `
    .week {
      display: flex;
      align-items: center;
    }
    .week erp-input {
      width: 150px;
    }
    :host-context([dir='rtl']) .flip {
      transform: scaleX(-1);
    }
    .legend {
      display: inline-flex;
      gap: var(--sp-2);
      align-items: center;
      font-size: 12px;
    }
    .key {
      display: inline-block;
      width: 12px;
      height: 12px;
      border-radius: 3px;
      margin-inline-start: var(--sp-2);
    }
    .key.leave,
    td.leave {
      background: color-mix(in srgb, var(--warning, #b7791f) 22%, var(--surface));
    }
    .key.overlap,
    td.overlap {
      background: color-mix(in srgb, var(--danger) 20%, var(--surface));
    }
    .key.dirty {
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
    .plan th[scope='row'] {
      position: sticky;
      inset-inline-start: 0;
      background: var(--surface);
      white-space: nowrap;
      text-align: start;
    }
    .plan thead th:first-child {
      inset-inline-start: 0;
      z-index: 3;
    }
    .plan tbody th {
      border-bottom: 1px solid var(--border);
      color: var(--text);
      z-index: 2;
    }
    .plan tbody th .muted {
      display: block;
      font-weight: 400;
    }
    .plan .today {
      box-shadow: inset 0 2px 0 var(--brand-500);
    }
    .steps {
      display: grid;
      gap: var(--sp-2);
    }
    .step {
      display: grid;
      grid-template-columns: minmax(0, 1fr) 70px auto auto;
      gap: var(--sp-2);
      align-items: center;
    }
    .who {
      display: grid;
      gap: 2px;
      max-height: 220px;
      overflow: auto;
      border: 1px solid var(--border);
      border-radius: var(--r-md);
      padding: var(--sp-2) var(--sp-3);
    }
    .who label {
      display: flex;
      gap: var(--sp-2);
      padding: 3px 0;
      font-size: 13px;
    }
    .plan td {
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

  protected readonly rotOpen = signal(false);
  protected readonly rotFrom = signal('');
  protected readonly rotTo = signal('');
  protected readonly rotSteps = signal<RotationStep[]>([]);
  protected readonly rotWho = signal<ReadonlySet<string>>(new Set());
  protected readonly rotation = submitState();
  protected readonly pattern = computed(() => rotationPattern(this.rotSteps()));
  protected readonly stepOptions = computed(() => [
    ...this.shifts().map((s) => ({ value: s.id, label: `${s.code} ${s.start_time}–${s.end_time}` })),
    { value: OFF as string, label: this.t()('roster.off') },
  ]);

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

  protected openRotation(): void {
    this.rotation.reset();
    this.rotFrom.set(this.start());
    this.rotTo.set(addDays(this.start(), 27));
    if (!this.rotSteps().length) this.rotSteps.set([{ shift: this.shifts()[0]?.id ?? OFF, days: 6 }, { shift: OFF, days: 1 }]);
    this.rotWho.set(new Set(this.employees().map((e) => e.id)));
    this.rotOpen.set(true);
  }

  protected setStep(i: number, change: Partial<RotationStep>): void {
    this.rotSteps.update((l) => l.map((s, k) => (k === i ? { ...s, ...change } : s)));
  }

  protected addStep(): void {
    this.rotSteps.update((l) => [...l, { shift: this.shifts()[0]?.id ?? OFF, days: 1 }]);
  }

  protected removeStep(i: number): void {
    this.rotSteps.update((l) => l.filter((_, k) => k !== i));
  }

  protected toggleWho(id: string): void {
    this.rotWho.update((s) => {
      const next = new Set(s);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  protected allWho(on: boolean): void {
    this.rotWho.set(new Set(on ? this.employees().map((e) => e.id) : []));
  }

  protected planRotation(): void {
    const t = this.t();
    const errors: Record<string, string> = {};
    const [from, to] = [this.rotFrom(), this.rotTo()];
    if (!from || !to || to < from || addDays(from, 399) < to) errors['range'] = t('roster.rotation.badRange');
    if (!this.pattern().length || this.rotSteps().some((s) => !(s.days >= 1))) errors['pattern'] = t('roster.rotation.needSteps');
    if (!this.rotWho().size) errors['who'] = t('roster.rotation.needWho');
    if (!this.rotation.check(errors)) return;
    this.rotation.run(
      () => this.api.rotation([...this.rotWho()], from, to, this.pattern()),
      (r) => {
        this.rotOpen.set(false);
        this.toast.success(this.t()('roster.rotation.done', { n: r.written }));
        this.loadWeek(this.dates()[0], this.dates()[6]);
      },
    );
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
