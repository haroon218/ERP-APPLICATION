import { ChangeDetectionStrategy, Component, computed, effect, inject, input, model, output, signal, untracked } from '@angular/core';
import { ToastService } from '../../core/notify/toast.service';
import { ButtonComponent, DialogComponent, FormFieldComponent, InputComponent, ProblemNoteComponent, SelectComponent } from '../../shared/ui';
import { submitState } from '../../shared/util/submit';
import { ReportFiltersComponent } from './report-filters';
import { ReportInfo, ReportParams, ReportSchedule, ReportsApi, missingFilter, ownParams, startParams } from './reports.api';
import { Every, WEEKDAYS, movesAlong, readCron, readRecipients, scheduleProblem, writeCron } from './schedule-text';

/** Drawer to have a report made and mailed on its own: which report, with which filters, when and to whom. */
@Component({
  selector: 'erp-schedule-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonComponent, DialogComponent, FormFieldComponent, InputComponent, ProblemNoteComponent, SelectComponent, ReportFiltersComponent],
  template: `
    <erp-dialog [title]="schedule() ? 'Change schedule' : 'Schedule a report'" [(visible)]="visible" [side]="true" width="480px">
      <div class="form">
        <erp-problem-note [problem]="submit.problem()" />
        <erp-form-field label="Report" [required]="true"><erp-select [options]="reports()" [value]="report()" (valueChange)="setReport($event)" [disabled]="!!schedule()" placeholder="Choose a report" ariaLabel="Report" /></erp-form-field>
        <erp-form-field label="Name" [required]="true" hint="The subject of the e-mail."><erp-input [(value)]="name" ariaLabel="Schedule name" /></erp-form-field>
        @if (info()?.filters?.length) {
          <div>
            <p class="cap">Filters</p>
            <erp-report-filters [filters]="info()!.filters!" [params]="params()" (changed)="change($event)" />
            @if (!moves()) {
              <p class="muted hint">With own dates every run sends the same days. Choose a period such as "This month" to move along.</p>
            }
          </div>
        }
        <div class="when">
          <erp-form-field label="Repeat"><erp-select [options]="repeats" [value]="every()" (valueChange)="every.set($any($event) ?? 'day')" ariaLabel="Repeat" /></erp-form-field>
          @switch (every()) {
            @case ('week') {
              <erp-form-field label="On"><erp-select [options]="weekdays" [value]="weekday()" (valueChange)="weekday.set($event ?? '1')" ariaLabel="Weekday" /></erp-form-field>
            }
            @case ('month') {
              <erp-form-field label="On day"><erp-select [options]="days" [value]="day()" (valueChange)="day.set($event ?? '1')" ariaLabel="Day of the month" /></erp-form-field>
            }
            @case ('other') {
              <erp-form-field label="Cron" hint="minute hour day month weekday"><erp-input [(value)]="cron" ariaLabel="Cron" /></erp-form-field>
            }
          }
          @if (every() !== 'other') {
            <erp-form-field label="At"><erp-input type="time" [(value)]="time" ariaLabel="Time" /></erp-form-field>
          }
        </div>
        <erp-form-field label="Send to" [hint]="'E-mail addresses with a comma between them. Left empty, it is kept here to download. Time zone ' + zone() + '.'"><erp-input [(value)]="to" ariaLabel="Recipients" /></erp-form-field>
        @if (schedule()) {
          <label class="chk"><button type="button" class="sw" role="switch" [attr.aria-checked]="active()" aria-label="Active" (click)="active.set(!active())"><i></i></button> Active</label>
        }
        @if (problem(); as p) {
          <div class="note note-danger" role="alert">{{ p }}</div>
        }
      </div>
      <div dialog-footer>
        <button erp-button type="button" (click)="visible.set(false)">Close</button>
        <button erp-button variant="primary" type="button" [loading]="submit.saving()" (click)="save()">Save schedule</button>
      </div>
    </erp-dialog>
  `,
  styles: `
    .form {
      display: grid;
      gap: var(--sp-3);
    }
    .when {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
      gap: var(--sp-3);
    }
    .cap {
      margin: 0 0 6px;
      font-size: 13px;
      font-weight: 500;
    }
    .hint {
      margin: 6px 0 0;
      font-size: 12px;
    }
    .chk {
      display: flex;
      gap: var(--sp-2);
      align-items: center;
      font-size: 13px;
    }
  `,
})
export class ScheduleFormComponent {
  private readonly api = inject(ReportsApi);
  private readonly toast = inject(ToastService);

  readonly catalog = input<ReportInfo[]>([]);
  /** The schedule to change; null adds one. */
  readonly schedule = input<ReportSchedule | null>(null);
  /** A new schedule starts from this report and its filters. */
  readonly start = input<{ report: string; params: ReportParams } | null>(null);
  readonly visible = model(false);
  readonly saved = output<void>();

  protected readonly repeats = [
    { value: 'day', label: 'Every day' },
    { value: 'week', label: 'Every week' },
    { value: 'month', label: 'Every month' },
    { value: 'other', label: 'Other (cron)' },
  ];
  protected readonly weekdays = WEEKDAYS.map((label, i) => ({ value: String(i + 1), label }));
  protected readonly days = Array.from({ length: 28 }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }));

  protected readonly report = signal<string | null>(null);
  protected readonly name = signal('');
  protected readonly params = signal<ReportParams>({});
  protected readonly every = signal<Every>('week');
  protected readonly time = signal('08:00');
  protected readonly weekday = signal('1');
  protected readonly day = signal('1');
  protected readonly cron = signal('0 8 * * 1-5');
  protected readonly to = signal('');
  protected readonly active = signal(true);
  protected readonly problem = signal<string | null>(null);
  protected readonly submit = submitState();
  protected readonly reports = computed(() => [...this.catalog()].sort((a, b) => a.title.localeCompare(b.title)).map((r) => ({ value: r.id, label: r.title })));
  protected readonly info = computed(() => this.catalog().find((r) => r.id === this.report()) ?? null);
  protected readonly moves = computed(() => movesAlong({ params: this.params() }));
  protected readonly zone = computed(() => this.schedule()?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone);

  constructor() {
    effect(() => {
      if (!this.visible()) return;
      const s = this.schedule();
      const st = this.start();
      untracked(() => {
        const w = readCron(s?.cron ?? '0 8 * * 1');
        this.report.set(s?.report_id ?? st?.report ?? null);
        this.name.set(s?.name ?? this.info()?.title ?? '');
        this.params.set({ ...(s?.params ?? st?.params ?? {}) });
        this.every.set(w.every);
        this.time.set(w.time);
        this.weekday.set(w.weekday);
        this.day.set(w.day);
        if (w.every === 'other') this.cron.set(w.cron);
        this.to.set((s?.recipients ?? []).join(', '));
        this.active.set(s?.is_active ?? true);
        this.problem.set(null);
        this.submit.reset();
      });
    });
  }

  protected setReport(id: string | null): void {
    const before = this.info()?.title;
    this.report.set(id);
    const r = this.info();
    this.params.set(r ? startParams(r) : {});
    if (!this.name() || this.name() === before) this.name.set(r?.title ?? '');
  }

  protected change(c: ReportParams): void {
    this.params.update((p) => ({ ...p, ...c }));
  }

  protected save(): void {
    const r = this.info();
    const w = { every: this.every(), time: this.time(), weekday: this.weekday(), day: this.day(), cron: this.cron() };
    const recipients = readRecipients(this.to());
    const need = r ? missingFilter(r, this.params()) : null;
    const msg = !r ? 'Choose the report.' : need ? `Choose: ${need.label}.` : scheduleProblem(this.name(), recipients, w);
    this.problem.set(msg);
    if (msg) return;
    this.submit.run(
      () => this.api.saveSchedule(this.schedule(), { name: this.name().trim(), report_id: r!.id, params: ownParams(r!, this.params()), cron: writeCron(w), timezone: this.zone(), recipients, is_active: this.active() }),
      (s) => {
        this.toast.success(`${s.name} is scheduled`);
        this.visible.set(false);
        this.saved.emit();
      },
    );
  }
}
