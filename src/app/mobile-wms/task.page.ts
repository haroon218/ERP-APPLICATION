import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { AuthStore } from '../core/auth/auth.store';
import { translator } from '../core/i18n/translator';
import { ProblemDetails, toProblem } from '../core/errors/problem';
import { ToastService } from '../core/notify/toast.service';
import { QtyPipe } from '../shared/pipes/format.pipes';
import { DecimalInputComponent } from '../shared/ui/inputs';
import { dec } from '../shared/util/decimal';
import { WmsApi, WmsTask, WmsWarehouse } from '../features/wms/wms.api';
import { MobileTasks } from './mobile-shell';
import { ScanInputComponent, StepKind, binCheck, expectedBin, qtyLeft, scannable, taskSteps } from './scanner';

/**
 * One task, step by step: scan the bin, scan the item, confirm the quantity (pick: bin first;
 * putaway and replenishment: item first, then the bin it goes into). Confirm sends the scanned
 * bin label and barcode, which the server checks again (POST /wms/tasks/{id}/confirm).
 */
@Component({
  selector: 'erp-mobile-task',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, QtyPipe, RouterLink, ScanInputComponent, DecimalInputComponent],
  template: `
    @if (loading()) {
      <p class="m-muted" role="status">{{ 'common.loading' | transloco }}</p>
    } @else if (!task()) {
      <p class="m-msg bad" role="alert">{{ 'scanner.task.gone' | transloco }}</p>
      <a class="m-btn block" routerLink="/m/tasks" style="display: grid; place-items: center">{{ 'scanner.task.back' | transloco }}</a>
    } @else if (task(); as t) {
      <section class="m-card">
        <div class="m-row">
          <span class="m-tag">{{ 'scanner.type.' + t.task_type | transloco }}</span>
          <span class="m-big">{{ left() | qty }}</span>
        </div>
        <strong>{{ t.item_name }}</strong>
        <span class="m-muted">{{ t.item_code }}@if (t.lot_no) { · {{ 'scanner.lot' | transloco }} {{ t.lot_no }}}</span>
        <div class="m-row m-muted">
          <span>{{ 'scanner.task.from' | transloco }}: <strong>{{ t.from_bin_code || '—' }}</strong></span>
          <span>{{ 'scanner.task.to' | transloco }}: <strong>{{ t.to_bin_code || '—' }}</strong></span>
        </div>
      </section>

      @if (done()) {
        <p class="m-msg ok" role="status">{{ 'scanner.task.confirmed' | transloco }}</p>
        <a class="m-btn primary block" routerLink="/m/tasks" style="display: grid; place-items: center">{{ 'scanner.task.backToList' | transloco }}</a>
      } @else if (!scannable(t)) {
        <p class="m-msg warn">{{ 'scanner.task.countHere' | transloco }}</p>
        <a class="m-btn block" routerLink="/m/count" style="display: grid; place-items: center">{{ 'scanner.tab.count' | transloco }}</a>
      } @else {
        <ol class="m-steps" [attr.aria-label]="'scanner.task.progress' | transloco">
          @for (s of steps(); track s; let i = $index) {
            <li [class.done]="i < stepIndex()"></li>
          }
        </ol>
        @switch (step()) {
          @case ('bin') {
            <h2>{{ 'scanner.task.scanBin' | transloco: { bin: expected() || '—' } }}</h2>
            <erp-scan-input [label]="'scanner.task.binLabel' | transloco" [goLabel]="'scanner.go' | transloco" (scanned)="onBin($event)" />
          }
          @case ('item') {
            <h2>{{ 'scanner.task.scanItem' | transloco: { item: t.item_code } }}</h2>
            <erp-scan-input [label]="'scanner.task.itemLabel' | transloco" [goLabel]="'scanner.go' | transloco" [disabled]="checking()" (scanned)="onItem($event)" />
          }
          @case ('qty') {
            <h2>{{ 'scanner.task.howMany' | transloco }}</h2>
            <erp-decimal-input [(value)]="qty" [precision]="6" [ariaLabel]="'scanner.task.qtyLabel' | transloco" (enter)="confirm()" />
            @if (t.task_type === 'pick' || t.task_type === 'replenish') {
              <label class="m-check"><input type="checkbox" [checked]="short()" (change)="short.set($any($event.target).checked)" /> {{ 'scanner.task.short' | transloco }}</label>
            }
            <button class="m-btn primary block" type="button" [disabled]="!validQty() || busy()" (click)="confirm()">
              {{ (busy() ? 'scanner.task.confirming' : 'scanner.task.confirm') | transloco }}
            </button>
          }
        }
        @if (warning()) {
          <p class="m-msg warn" role="status">{{ warning() }}</p>
        }
        @if (message()) {
          <p class="m-msg bad" role="alert">{{ message() }}</p>
        }
        @if (problem(); as p) {
          <p class="m-msg bad" role="alert">{{ p.title }}@if (p.detail) {: {{ p.detail }}}</p>
        }
        <div class="m-row">
          @if (stepIndex() > 0) {
            <button class="m-btn" type="button" (click)="back()">{{ 'scanner.task.stepBack' | transloco }}</button>
          }
          <a class="m-btn" routerLink="/m/tasks" style="display: grid; place-items: center">{{ 'scanner.task.later' | transloco }}</a>
        </div>
      }
    }
  `,
})
export class MobileTaskPage {
  /** Route parameter :id (component input binding). */
  readonly id = input<string>('');

  private readonly api = inject(WmsApi);
  private readonly tasks = inject(MobileTasks);
  private readonly toast = inject(ToastService);
  private readonly wh = inject(WmsWarehouse);
  private readonly canExecute = inject(AuthStore).can('wms.task.execute');
  private readonly t = translator('scanner');
  protected readonly scannable = scannable;

  protected readonly loading = signal(true);
  protected readonly task = signal<WmsTask | null>(null);
  protected readonly steps = computed(() => (this.task() ? taskSteps(this.task()!) : []));
  protected readonly stepIndex = signal(0);
  protected readonly step = computed<StepKind | null>(() => this.steps()[this.stepIndex()] ?? null);
  protected readonly expected = computed(() => (this.task() ? expectedBin(this.task()!) : ''));
  protected readonly left = computed(() => (this.task() ? qtyLeft(this.task()!) : '0'));

  protected readonly binCode = signal('');
  protected readonly barcode = signal('');
  protected readonly qty = signal('');
  protected readonly short = signal(false);
  protected readonly checking = signal(false);
  protected readonly busy = signal(false);
  protected readonly done = signal(false);
  protected readonly warning = signal('');
  protected readonly message = signal('');
  protected readonly problem = signal<ProblemDetails | null>(null);
  protected readonly validQty = computed(() => this.short() || (this.qty() !== '' && dec(this.qty()).gt(0)));

  constructor() {
    effect(() => {
      const id = this.id();
      const wh = this.wh.id();
      if (!id || !wh) return;
      untracked(() => this.open(wh, id));
    });
  }

  private open(wh: string, id: string): void {
    this.loading.set(true);
    this.tasks.find(wh, id).subscribe({
      next: (t) => {
        this.task.set(t);
        this.qty.set(t ? qtyLeft(t) : '');
        this.loading.set(false);
        // Starting marks the task in progress for this worker; a task already started stays as it is.
        if (t && this.canExecute && t.status !== 'in_progress' && scannable(t)) {
          this.api.startTask(t.id).subscribe({ next: (s) => this.update(s), error: (e: unknown) => this.problem.set(toProblem(e)) });
        }
      },
      error: (e: unknown) => {
        this.loading.set(false);
        this.problem.set(toProblem(e));
      },
    });
  }

  private update(changed: WmsTask): void {
    const merged = { ...this.task()!, ...changed };
    this.task.set(merged);
    this.tasks.put(merged);
  }

  private next(): void {
    this.message.set('');
    this.stepIndex.update((i) => i + 1);
  }

  protected back(): void {
    this.message.set('');
    this.warning.set('');
    this.stepIndex.update((i) => Math.max(0, i - 1));
  }

  protected onBin(code: string): void {
    const t = this.task();
    if (!t) return;
    const check = binCheck(t, code);
    if (check === 'wrong') {
      this.message.set(this.t()('scanner.task.wrongBin', { scanned: code, bin: this.expected() }));
      return;
    }
    this.warning.set(check === 'other' ? this.t()('scanner.task.otherBin', { scanned: code, bin: this.expected() }) : '');
    this.binCode.set(code);
    this.next();
  }

  /** The barcode is resolved first, so a wrong item is caught on the spot. */
  protected onItem(code: string): void {
    const t = this.task();
    const wh = this.wh.id();
    if (!t || !wh) return;
    this.checking.set(true);
    this.message.set('');
    this.api.scanItem(wh, code).subscribe({
      next: (item) => {
        this.checking.set(false);
        if (item.item_id !== t.item_id) {
          this.message.set(this.t()('scanner.task.wrongItem', { scanned: item.name || code, item: t.item_name }));
          return;
        }
        this.barcode.set(code);
        this.next();
      },
      error: () => {
        this.checking.set(false);
        this.message.set(this.t()('scanner.task.unknownCode', { code }));
      },
    });
  }

  protected confirm(): void {
    const t = this.task();
    if (!t || !this.validQty() || this.busy()) return;
    this.busy.set(true);
    this.problem.set(null);
    this.api
      .confirmTask(t.id, { qty: this.qty() || '0', bin_code: this.binCode() || undefined, barcode: this.barcode() || undefined, short: this.short() || undefined })
      .subscribe({
        next: (out) => {
          this.busy.set(false);
          this.toast.success(this.t()('scanner.task.confirmed'));
          if (out.status === 'done' || out.status === 'cancelled' || this.short()) {
            this.tasks.drop(t.id);
            this.done.set(true);
          } else {
            // Part of the quantity moved: the task stays open for the rest.
            this.update(out);
            this.qty.set(qtyLeft({ ...t, ...out }));
            this.stepIndex.set(0);
          }
        },
        error: (e: unknown) => {
          this.busy.set(false);
          this.problem.set(toProblem(e));
        },
      });
  }
}
