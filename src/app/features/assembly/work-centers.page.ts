import { ChangeDetectionStrategy, Component, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { ButtonComponent, CardComponent, DecimalInputComponent, DialogComponent, FormFieldComponent, InputComponent, PageHeaderComponent } from '../../shared/ui';
import { formatMoney } from '../../shared/util/decimal';
import { trimZeros } from '../../shared/util/doc-lines';
import { ShopfloorApi, WorkCenter, workCenterProblem } from './shopfloor.api';

/**
 * Make → Work Centers (X8, ADR-0054): the machines and benches work orders run on. Capacity (minutes a day) feeds
 * the machine load report; the hourly rates charge labor and overhead to work orders by the minutes reported.
 */
@Component({
  selector: 'erp-work-centers-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, ButtonComponent, CardComponent, DecimalInputComponent, DialogComponent, FormFieldComponent, InputComponent, PageHeaderComponent],
  template: `
    <erp-page-header title="Work centers" subtitle="Machines and benches: how many minutes they work a day and what an hour costs.">
      <a erp-button routerLink="/make/routings">Routings</a>
      @if (canCreate) {<button erp-button variant="primary" type="button" data-new-wc (click)="start()">New work center</button>}
    </erp-page-header>
    @if (error(); as p) {<p class="err" role="alert">{{ p.detail || p.title }}</p>}
    <erp-card [flush]="true">
      <table class="erp-table" aria-label="Work centers">
        <thead><tr><th>Code</th><th>Name</th><th class="num">Minutes a day</th><th class="num">Labor / hour</th><th class="num">Machine / hour</th><th class="num">Overhead / hour</th></tr></thead>
        <tbody>
          @for (w of rows(); track w.id) {
            <tr>
              <td>{{ w.code }}</td>
              <td>{{ w.name }}@if (!w.is_active) {<span class="muted"> · off</span>}</td>
              <td class="num">{{ qty(w.capacity_per_day) }}</td>
              <td class="num">{{ money(w.labor_rate) }}</td>
              <td class="num">{{ money(w.machine_rate) }}</td>
              <td class="num">{{ money(w.overhead_rate) }}</td>
            </tr>
          } @empty {
            <tr><td colspan="6" class="muted">No work centers yet. Add the saw, the oven or the assembly bench your products go through.</td></tr>
          }
        </tbody>
      </table>
    </erp-card>

    <erp-dialog title="New work center" [(visible)]="formOpen">
      <div class="doc-head">
        <erp-form-field label="Code" [required]="true"><erp-input [(value)]="fCode" ariaLabel="Work center code" placeholder="SAW" /></erp-form-field>
        <erp-form-field label="Name" [required]="true"><erp-input [(value)]="fName" ariaLabel="Work center name" placeholder="Panel saw" /></erp-form-field>
        <erp-form-field label="Minutes a day" hint="One shift of 8 hours is 480."><erp-decimal-input [(value)]="fCapacity" [precision]="0" ariaLabel="Minutes a day" /></erp-form-field>
        <erp-form-field label="Labor per hour"><erp-decimal-input [(value)]="fLabor" [precision]="2" ariaLabel="Labor per hour" /></erp-form-field>
        <erp-form-field label="Machine per hour"><erp-decimal-input [(value)]="fMachine" [precision]="2" ariaLabel="Machine per hour" /></erp-form-field>
        <erp-form-field label="Overhead per hour"><erp-decimal-input [(value)]="fOverhead" [precision]="2" ariaLabel="Overhead per hour" /></erp-form-field>
      </div>
      @if (fError()) {<p class="err" role="alert">{{ fError() }}</p>}
      <div dialog-footer>
        <button erp-button type="button" (click)="formOpen.set(false)">Go back</button>
        <button erp-button variant="primary" type="button" data-save-wc [loading]="busy()" (click)="save()">Save</button>
      </div>
    </erp-dialog>
  `,
  styles: `
    .err { color: var(--danger); }
  `,
})
export class WorkCentersPage {
  private readonly api = inject(ShopfloorApi);
  private readonly ctx = inject(ContextStore);
  private readonly toast = inject(ToastService);
  protected readonly canCreate = inject(AuthStore).can('mfg.work_center.create');

  protected readonly rows = signal<WorkCenter[]>([]);
  protected readonly error = signal<ProblemDetails | null>(null);
  protected readonly busy = signal(false);
  protected readonly formOpen = signal(false);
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
    this.api.workCenters().subscribe({ next: (r) => this.rows.set(r), error: (e: unknown) => this.error.set(toProblem(e)) });
  }

  protected money(v: string): string {
    return formatMoney(v);
  }

  protected qty(v: string): string {
    return trimZeros(v);
  }

  protected start(): void {
    this.fCode.set('');
    this.fName.set('');
    this.fCapacity.set('480');
    this.fLabor.set('');
    this.fMachine.set('');
    this.fOverhead.set('');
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
    this.api.createWorkCenter(body).subscribe({
      next: () => {
        this.busy.set(false);
        this.formOpen.set(false);
        this.toast.success(`Work center ${body.code} added`);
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
