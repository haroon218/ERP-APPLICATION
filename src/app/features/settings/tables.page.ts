import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { translator } from '../../core/i18n/translator';
import { ToastService } from '../../core/notify/toast.service';
import { ButtonComponent, CardComponent, EmptyStateComponent, ErrorStateComponent, SkeletonComponent, DialogComponent, IconComponent, DecimalInputComponent, FormFieldComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent } from '../../shared/ui';
import { loadState } from '../../shared/util/load';
import { RegistersApi, TableBody, TableRow } from './registers.api';
import { SETTINGS_FORM_STYLES } from './settings-shared';

const blank = (): TableBody & { id: string } => ({ id: '', code: '', area: '', seats: 4, is_active: true });

/** Settings → Tables: the restaurant's dining tables. The till works by table once there is one. */
@Component({
  selector: 'erp-tables-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, ButtonComponent, CardComponent, DialogComponent, IconComponent, DecimalInputComponent, FormFieldComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent, EmptyStateComponent, ErrorStateComponent, SkeletonComponent],
  styles: [
    SETTINGS_FORM_STYLES,
    `.stack { display: grid; gap: var(--sp-4); }
     .check { margin-top: 0; }
     .floor { display: grid; grid-template-columns: repeat(auto-fill, minmax(132px, 1fr)); gap: 10px; }
     .table { display: grid; gap: 2px; min-height: 92px; align-content: center; padding: 10px 14px; border: 1px solid var(--border); border-radius: var(--r-lg); background: var(--surface); color: var(--text); font: inherit; text-align: start; cursor: pointer; }
     .table:hover { border-color: var(--brand-500); }
     .table strong { font-size: 18px; }
     .table span { font-size: 12px; color: var(--text-muted); }
     .table.busy { background: var(--warning-bg); border-color: var(--warning); }
     .table.off { opacity: 0.55; border-style: dashed; }`,
  ],
  template: `
    <erp-page-header [title]="'settings.tables.title' | transloco" [subtitle]="'settings.tables.subtitle' | transloco">
      <button erp-button variant="primary" type="button" (click)="add()"><erp-icon name="plus" [size]="16" /> {{ 'settings.tables.add' | transloco }}</button>
    </erp-page-header>
    <div class="doc-stack">
      @if (list.error(); as e) {
        <erp-error-state [problem]="e" (retry)="load()" />
      } @else if (list.loading() && !list.data()) {
        <erp-skeleton [lines]="4" />
      } @else {
        @if (list.data()?.length) {
          <div class="kpis">
            <div><b>{{ stats().active }}</b><span>{{ 'settings.tables.inUse' | transloco }}</span></div>
            <div><b>{{ stats().seats }}</b><span>{{ 'settings.tables.seats' | transloco }}</span></div>
            <div [class.warn]="stats().busy"><b>{{ stats().busy }}</b><span>{{ 'settings.tables.open' | transloco }}</span></div>
          </div>
        }
        @for (a of areas(); track a.name) {
          <erp-card [title]="a.name || ('settings.tables.noArea' | transloco)">
            <div class="floor">
              @for (r of a.tables; track r.id) {
                <button type="button" class="table" [class.busy]="r.held_cart_id" [class.off]="!r.is_active" (click)="edit(r)">
                  <strong>{{ r.code }}</strong>
                  <span>{{ 'settings.tables.seatsN' | transloco: { n: r.seats } }}</span>
                  <span>{{ (!r.is_active ? 'settings.registers.inactive' : r.held_cart_id ? 'settings.tables.open' : 'settings.tables.free') | transloco }}</span>
                </button>
              }
            </div>
          </erp-card>
        } @empty {
          <erp-card>
            <erp-empty-state [title]="'settings.tables.empty' | transloco" [message]="'settings.tables.codeHint' | transloco">
              <button erp-button variant="primary" type="button" (click)="add()">{{ 'settings.tables.add' | transloco }}</button>
            </erp-empty-state>
          </erp-card>
        }
      }
    </div>

    <erp-dialog [side]="true" width="420px" [title]="(v().id ? 'settings.tables.edit' : 'settings.tables.add') | transloco" [(visible)]="open">
      <div class="stack">
        <erp-form-field [label]="'settings.tables.code' | transloco" [required]="true" [hint]="'settings.tables.codeHint' | transloco">
          <erp-input [value]="v().code" (valueChange)="set('code', $event)" [ariaLabel]="'settings.tables.code' | transloco" />
        </erp-form-field>
        <erp-form-field [label]="'settings.tables.area' | transloco" [hint]="'settings.tables.areaHint' | transloco">
          <erp-input [value]="v().area" (valueChange)="set('area', $event)" [ariaLabel]="'settings.tables.area' | transloco" />
        </erp-form-field>
        <erp-form-field [label]="'settings.tables.seats' | transloco">
          <erp-decimal-input [precision]="0" [value]="'' + v().seats" (valueChange)="set('seats', +$event || 0)" [ariaLabel]="'settings.tables.seats' | transloco" />
        </erp-form-field>
        <label class="check">
          <input type="checkbox" [checked]="v().is_active" (change)="set('is_active', $any($event.target).checked)" />
          {{ 'settings.tables.active' | transloco }}
        </label>
        <erp-problem-note [problem]="saveError()" />
      </div>
      <ng-container dialog-footer>
        <button erp-button type="button" (click)="open.set(false)">{{ 'common.cancel' | transloco }}</button>
        <button erp-button variant="primary" type="button" [disabled]="saving() || !v().code.trim()" (click)="save()">{{ 'common.save' | transloco }}</button>
      </ng-container>
    </erp-dialog>
  `,
})
export class TablesPage {
  private readonly api = inject(RegistersApi);
  private readonly ctx = inject(ContextStore);
  private readonly toast = inject(ToastService);
  private readonly t = translator('settings');

  protected readonly list = loadState<TableRow[]>();
  protected readonly v = signal(blank());
  protected readonly saving = signal(false);
  protected readonly saveError = signal<ProblemDetails | null>(null);

  protected readonly open = signal(false);
  protected readonly stats = computed(() => {
    const on = (this.list.data() ?? []).filter((r) => r.is_active);
    return { active: on.length, seats: on.reduce((n, r) => n + r.seats, 0), busy: on.filter((r) => r.held_cart_id).length };
  });
  /** The tables of each area, T2 before T10. */
  protected readonly areas = computed(() => {
    const by = new Map<string, TableRow[]>();
    for (const r of this.list.data() ?? []) by.set(r.area, [...(by.get(r.area) ?? []), r]);
    return [...by].map(([name, tables]) => ({ name, tables: tables.sort((x, y) => x.code.localeCompare(y.code, undefined, { numeric: true })) }));
  });

  constructor() {
    effect(() => {
      if (this.ctx.companyId()) untracked(() => this.load());
    });
  }

  protected load(): void {
    this.list.run(this.api.tables());
  }

  protected set<K extends keyof TableBody>(key: K, value: TableBody[K]): void {
    this.v.update((v) => ({ ...v, [key]: value }));
  }

  protected add(): void {
    this.saveError.set(null);
    // The next table is usually in the same area as the last one.
    this.v.set({ ...blank(), area: this.v().area });
    this.open.set(true);
  }

  protected edit(r: TableRow): void {
    this.open.set(true);
    this.saveError.set(null);
    this.v.set({ id: r.id, code: r.code, area: r.area, seats: r.seats, is_active: r.is_active });
  }

  protected save(): void {
    const { id, ...body } = this.v();
    if (this.saving() || !body.code.trim()) return;
    this.saving.set(true);
    this.saveError.set(null);
    this.api.saveTable(id, { ...body, code: body.code.trim(), area: body.area.trim() }).subscribe({
      next: (r) => {
        this.toast.success(this.t()('settings.tables.saved', { code: r.code }));
        this.open.set(false);
        this.saving.set(false);
        this.load();
      },
      error: (e: unknown) => {
        this.saveError.set(toProblem(e));
        this.saving.set(false);
      },
    });
  }
}
