import { ChangeDetectionStrategy, Component, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Observable } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { BadgeComponent, ButtonComponent, CardComponent, DecimalInputComponent, DialogComponent, EmptyStateComponent, ErrorStateComponent, FormFieldComponent, InputComponent, PageHeaderComponent, SkeletonComponent } from '../../shared/ui';
import { formatMoney, sum } from '../../shared/util/decimal';
import { trimZeros } from '../../shared/util/doc-lines';
import { ShopfloorApi, WorkCenter, workCenterProblem } from './shopfloor.api';

/**
 * Make → Work Centers (X8, ADR-0054): the machines and benches work orders run on. Capacity (minutes a day) feeds
 * the machine load report; the hourly rates charge labor and overhead to work orders by the minutes reported.
 */
@Component({
  selector: 'erp-work-centers-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, ButtonComponent, CardComponent, DecimalInputComponent, DialogComponent, FormFieldComponent, InputComponent, PageHeaderComponent, BadgeComponent, EmptyStateComponent, ErrorStateComponent, SkeletonComponent],
  template: `
    <erp-page-header title="Work centers" subtitle="Machines and benches: how many minutes they work a day and what an hour costs">
      <a erp-button routerLink="/make/routings">Routings</a>
      @if (canCreate) {<button erp-button variant="primary" type="button" data-new-wc (click)="start()">New work center</button>}
    </erp-page-header>
    <erp-card [flush]="true">
      @if (error(); as p) {
        <erp-error-state [problem]="p" (retry)="load()" />
      } @else if (loading()) {
        <div class="pad"><erp-skeleton [lines]="4" height="24px" /></div>
      } @else if (!rows().length) {
        <erp-empty-state title="No work centers yet" message="Add the saw, the oven or the assembly bench your products go through. Routings and the machine load report use them.">
          @if (canCreate) {<button erp-button type="button" (click)="start()">New work center</button>}
        </erp-empty-state>
      } @else {
        <div class="wide">
          <table class="erp-table" aria-label="Work centers">
            <thead><tr><th>Code</th><th>Name</th><th class="num">Minutes a day</th><th class="num">Labor / hour</th><th class="num">Machine / hour</th><th class="num">Overhead / hour</th><th class="num">An hour costs</th><th><span class="sr-only">Actions</span></th></tr></thead>
            <tbody>
              @for (w of rows(); track w.id) {
                <tr>
                  <td><strong>{{ w.code }}</strong></td>
                  <td>{{ w.name }} @if (!w.is_active) {<erp-badge tone="neutral">Off</erp-badge>}</td>
                  <td class="num">{{ qty(w.capacity_per_day) }}</td>
                  <td class="num">{{ money(w.labor_rate) }}</td>
                  <td class="num">{{ money(w.machine_rate) }}</td>
                  <td class="num">{{ money(w.overhead_rate) }}</td>
                  <td class="num"><strong>{{ money(hour(w)) }}</strong></td>
                  <td class="act">@if (canEdit) {<button erp-button size="sm" variant="ghost" type="button" [attr.aria-label]="'Change ' + w.name" (click)="start(w)">Change</button>}</td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }
    </erp-card>

    <erp-dialog [title]="was() ? 'Change ' + was()!.name : 'New work center'" [(visible)]="formOpen" [side]="true" width="440px">
      <div class="stack">
        <erp-form-field label="Code" [required]="true"><erp-input [(value)]="fCode" ariaLabel="Work center code" placeholder="SAW" /></erp-form-field>
        <erp-form-field label="Name" [required]="true"><erp-input [(value)]="fName" ariaLabel="Work center name" placeholder="Panel saw" /></erp-form-field>
        <erp-form-field label="Minutes a day" hint="One shift of 8 hours is 480."><erp-decimal-input [(value)]="fCapacity" [precision]="0" ariaLabel="Minutes a day" /></erp-form-field>
        <erp-form-field label="Labor per hour"><erp-decimal-input [(value)]="fLabor" [precision]="2" ariaLabel="Labor per hour" /></erp-form-field>
        <erp-form-field label="Machine per hour"><erp-decimal-input [(value)]="fMachine" [precision]="2" ariaLabel="Machine per hour" /></erp-form-field>
        <erp-form-field label="Overhead per hour"><erp-decimal-input [(value)]="fOverhead" [precision]="2" ariaLabel="Overhead per hour" /></erp-form-field>
        @if (was()) {
          <div class="line"><span id="wc-on">In use</span><button class="sw" type="button" role="switch" aria-labelledby="wc-on" [attr.aria-checked]="fActive()" (click)="fActive.set(!fActive())"><i></i></button></div>
        }
        <p class="muted">An hour here costs <b>{{ money(hourNow()) }}</b>.</p>
        @if (fError()) {<div class="note note-danger" role="alert">{{ fError() }}</div>}
      </div>
      <div dialog-footer>
        <button erp-button type="button" (click)="formOpen.set(false)">Go back</button>
        <button erp-button variant="primary" type="button" data-save-wc [loading]="busy()" (click)="save()">Save</button>
      </div>
    </erp-dialog>
  `,
  styles: `
    .pad { padding: 12px 18px; }
    .wide { overflow-x: auto; }
    .stack { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--sp-3); }
    .act { width: 1%; white-space: nowrap; }
    .line { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-3); font-weight: 550; font-size: 13px; }
    .stack p { margin: 0; }
  `,
})
export class WorkCentersPage {
  private readonly api = inject(ShopfloorApi);
  private readonly ctx = inject(ContextStore);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);
  protected readonly canCreate = this.auth.can('mfg.work_center.create');
  protected readonly canEdit = this.auth.can('mfg.work_center.edit');

  protected readonly rows = signal<WorkCenter[]>([]);
  protected readonly error = signal<ProblemDetails | null>(null);
  protected readonly loading = signal(true);
  protected readonly busy = signal(false);
  protected readonly formOpen = signal(false);
  /** The work center being changed; null while adding one. */
  protected readonly was = signal<WorkCenter | null>(null);
  protected readonly fActive = signal(true);
  protected readonly fCode = signal('');
  protected readonly fName = signal('');
  protected readonly fCapacity = signal('480');
  protected readonly fLabor = signal('');
  protected readonly fMachine = signal('');
  protected readonly fOverhead = signal('');
  protected readonly fError = signal('');

  constructor() {
    effect(() => {
      if (this.ctx.companyId()) untracked(() => this.load());
    });
  }

  protected load(): void {
    this.error.set(null);
    this.api.workCenters().subscribe({
      next: (r) => {
        this.rows.set(r);
        this.loading.set(false);
      },
      error: (e: unknown) => {
        this.error.set(toProblem(e));
        this.loading.set(false);
      },
    });
  }

  protected hour(w: Pick<WorkCenter, 'labor_rate' | 'machine_rate' | 'overhead_rate'>): string {
    return sum([w.labor_rate || '0', w.machine_rate || '0', w.overhead_rate || '0']).toString();
  }

  protected hourNow(): string {
    return this.hour({ labor_rate: this.fLabor(), machine_rate: this.fMachine(), overhead_rate: this.fOverhead() });
  }

  protected money(v: string): string {
    return formatMoney(v);
  }

  protected qty(v: string): string {
    return trimZeros(v);
  }

  protected start(w?: WorkCenter): void {
    this.was.set(w ?? null);
    this.fActive.set(w?.is_active ?? true);
    this.fCode.set(w?.code ?? '');
    this.fName.set(w?.name ?? '');
    this.fCapacity.set(trimZeros(w?.capacity_per_day ?? '480'));
    this.fLabor.set(trimZeros(w?.labor_rate ?? ''));
    this.fMachine.set(trimZeros(w?.machine_rate ?? ''));
    this.fOverhead.set(trimZeros(w?.overhead_rate ?? ''));
    this.fError.set('');
    this.formOpen.set(true);
  }

  protected save(): void {
    const body = {
      code: this.fCode().trim().toUpperCase(),
      name: this.fName().trim(),
      capacity_per_day: this.fCapacity() || '0',
      labor_rate: this.fLabor() || '0',
      machine_rate: this.fMachine() || '0',
      overhead_rate: this.fOverhead() || '0',
    };
    const p = workCenterProblem(body);
    if (p) return this.fError.set(p);
    this.busy.set(true);
    const was = this.was();
    const saved: Observable<unknown> = was ? this.api.changeWorkCenter(was.id, { ...body, is_active: this.fActive(), version: was.version }) : this.api.createWorkCenter(body);
    saved.subscribe({
      next: () => {
        this.busy.set(false);
        this.formOpen.set(false);
        this.toast.success(`Work center ${body.code} ${was ? 'changed' : 'added'}`);
        this.load();
      },
      error: (e: unknown) => {
        this.busy.set(false);
        const pr = toProblem(e);
        this.fError.set(pr.detail || pr.title);
      },
    });
  }
}
