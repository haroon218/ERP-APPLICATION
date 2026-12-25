import { ChangeDetectionStrategy, Component, effect, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { AuthStore } from '../core/auth/auth.store';
import { ProblemDetails, toProblem } from '../core/errors/problem';
import { IconComponent } from '../shared/ui/icon';
import { QtyPipe } from '../shared/pipes/format.pipes';
import { WmsApi, WmsTask, WmsWarehouse } from '../features/wms/wms.api';
import { MobileTasks } from './mobile-shell';
import { qtyLeft } from './scanner';

/** My tasks in walking order, and "Next task" to pull the next free one. Tapping a task opens its steps. */
@Component({
  selector: 'erp-mobile-tasks',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, QtyPipe, IconComponent],
  template: `
    @if (!wh.id()) {
      <p class="m-msg warn">{{ 'scanner.chooseWarehouse' | transloco }}</p>
    } @else {
      @if (canExecute) {
        <button class="m-btn primary block" type="button" [disabled]="pulling()" (click)="pullNext()">
          {{ (pulling() ? 'scanner.tasks.pulling' : 'scanner.tasks.next') | transloco }}
        </button>
      }
      @if (none()) {
        <p class="m-msg ok" role="status">{{ 'scanner.tasks.noneFree' | transloco }}</p>
      }
      @if (problem(); as p) {
        <p class="m-msg bad" role="alert">{{ p.title }}@if (p.detail) {: {{ p.detail }}}</p>
        <button class="m-btn" type="button" (click)="load()">{{ 'common.retry' | transloco }}</button>
      }
      <div class="m-row">
        <h2>{{ 'scanner.tasks.mine' | transloco }}@if (tasks.list().length) { ({{ tasks.list().length }})}</h2>
        <button class="m-btn icon" type="button" [disabled]="loading()" (click)="load()" [attr.aria-label]="'scanner.refresh' | transloco"><erp-icon name="refresh" [size]="20" /></button>
      </div>
      @if (loading() && !tasks.list().length) {
        <p class="m-muted" role="status">{{ 'common.loading' | transloco }}</p>
      } @else if (!tasks.list().length) {
        <p class="m-empty"><erp-icon name="inbox" [size]="32" />{{ 'scanner.tasks.empty' | transloco }}</p>
      }
      <ul class="m-list">
        @for (t of tasks.list(); track t.id) {
          <li>
            <button class="m-card" type="button" style="width: 100%" (click)="open(t)">
              <div class="m-row">
                <span class="m-tag">{{ 'scanner.type.' + t.task_type | transloco }}</span>
                <span class="m-muted">{{ 'scanner.status.' + t.status | transloco }}</span>
              </div>
              <strong>{{ t.item_name }}</strong>
              @if (t.lot_no) {<span class="m-muted">{{ 'scanner.lot' | transloco }} {{ t.lot_no }}</span>}
              <div class="m-row">
                <span class="m-way"><b>{{ t.from_bin_code || '—' }}</b><erp-icon class="flip" name="right" [size]="16" /><b>{{ t.to_bin_code || '—' }}</b></span>
                <span class="m-big">{{ left(t) | qty }}</span>
              </div>
            </button>
          </li>
        }
      </ul>
    }
  `,
})
export class MobileTasksPage {
  private readonly api = inject(WmsApi);
  private readonly router = inject(Router);
  protected readonly tasks = inject(MobileTasks);
  protected readonly wh = inject(WmsWarehouse);
  protected readonly canExecute = inject(AuthStore).can('wms.task.execute');
  protected readonly left = qtyLeft;

  protected readonly loading = signal(false);
  protected readonly pulling = signal(false);
  protected readonly none = signal(false);
  protected readonly problem = signal<ProblemDetails | null>(null);

  constructor() {
    effect(() => {
      if (this.wh.id()) this.load();
    });
  }

  protected load(): void {
    const wh = this.wh.id();
    if (!wh) return;
    this.loading.set(true);
    this.problem.set(null);
    this.tasks.load(wh).subscribe({
      next: () => this.loading.set(false),
      error: (e: unknown) => {
        this.loading.set(false);
        this.problem.set(toProblem(e));
      },
    });
  }

  protected pullNext(): void {
    const wh = this.wh.id();
    if (!wh) return;
    this.pulling.set(true);
    this.none.set(false);
    this.problem.set(null);
    this.api.pullNextTask(wh).subscribe({
      next: (t) => {
        this.pulling.set(false);
        if (!t) {
          this.none.set(true);
          return;
        }
        this.tasks.put(t);
        this.open(t);
      },
      error: (e: unknown) => {
        this.pulling.set(false);
        const p = toProblem(e);
        if (p.status === 404) this.none.set(true);
        else this.problem.set(p);
      },
    });
  }

  protected open(t: WmsTask): void {
    void this.router.navigate(['/m/tasks', t.id]);
  }
}
