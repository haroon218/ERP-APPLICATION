import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Observable } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { ItemRef, LookupApi, itemDetail, itemLabel } from '../../shared/data/lookup.api';
import { AutocompleteComponent, BadgeComponent, ButtonComponent, CardComponent, DecimalInputComponent, DialogComponent, EmptyStateComponent, ErrorStateComponent, FormFieldComponent, InputComponent, PageHeaderComponent, SelectComponent, SkeletonComponent } from '../../shared/ui';
import { trimZeros } from '../../shared/util/doc-lines';
import { Routing, RoutingOp, ShopfloorApi, WorkCenter, routingOps, routingProblem } from './shopfloor.api';

interface StepRow {
  work_center_id: string | null;
  description: string;
  setup: string;
  run: string;
}

const blankStep = (): StepRow => ({ work_center_id: null, description: '', setup: '', run: '' });

/**
 * Make → Routings (X8, ADR-0054): the steps a product goes through, each on a work center with its setup and run
 * minutes. A recipe names its routing; a work order copies the steps and plans their minutes from the quantity.
 */
@Component({
  selector: 'erp-routings-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, AutocompleteComponent, ButtonComponent, CardComponent, DecimalInputComponent, DialogComponent, FormFieldComponent, InputComponent, PageHeaderComponent, SelectComponent, BadgeComponent, EmptyStateComponent, ErrorStateComponent, SkeletonComponent],
  template: `
    <erp-page-header title="Routings" subtitle="The steps each product goes through, on which work center, and how long they take">
      <a erp-button routerLink="/make/work-centers">Work centers</a>
      @if (canCreate) {<button erp-button variant="primary" type="button" data-new-routing [disabled]="!centers().length" (click)="start()">New routing</button>}
    </erp-page-header>
    <div class="doc-stack">
      @if (error(); as p) {
        <erp-error-state [problem]="p" (retry)="load()" />
      } @else if (loading()) {
        <erp-card><erp-skeleton [lines]="4" height="24px" /></erp-card>
      } @else if (!rows().length) {
        <erp-card>
          @if (centers().length) {
            <erp-empty-state title="No routings yet" message="A routing turns time on the shop floor into the cost of what is made. A recipe names its routing, and a work order copies the steps.">
              @if (canCreate) {<button erp-button type="button" (click)="start()">New routing</button>}
            </erp-empty-state>
          } @else {
            <erp-empty-state title="Add work centers first" message="Each step of a routing runs on a machine or a bench."><a erp-button routerLink="/make/work-centers">Work centers</a></erp-empty-state>
          }
        </erp-card>
      } @else {
        @for (r of rows(); track r.id) {
          <erp-card [title]="r.item_name" [subtitle]="r.code + (r.name !== r.code ? ' · ' + r.name : '')" [flush]="true">
            @if (r.is_default) {<erp-badge card-actions tone="success">In use</erp-badge>}
            @if (canEdit) {<button card-actions erp-button size="sm" variant="ghost" type="button" [attr.aria-label]="'Change ' + r.code" (click)="start(r)">Change</button>}
            <div class="wide">
              <table class="erp-table" [attr.aria-label]="'Routing ' + r.code">
                <thead><tr><th>Step</th><th>Work center</th><th>What is done</th><th class="num">Setup min</th><th class="num">Min per unit</th><th class="num">For 10</th></tr></thead>
                <tbody>
                  @for (o of r.operations; track o.seq) {
                    <tr>
                      <td>{{ o.seq }}</td>
                      <td>{{ o.work_center_name }} <span class="muted">{{ o.work_center_code }}</span></td>
                      <td>{{ o.description }}</td>
                      <td class="num">{{ qty(o.setup_minutes) }}</td>
                      <td class="num">{{ qty(o.run_minutes_per_unit) }}</td>
                      <td class="num">{{ forTen(o) }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          </erp-card>
        }
      }
    </div>

    <erp-dialog [title]="was() ? 'Change ' + was()!.code + ' of ' + was()!.item_name : 'New routing'" [(visible)]="formOpen" [side]="true" width="860px">
      <div class="grid">
        @if (!was()) {
          <erp-form-field label="Product" [required]="true">
            <erp-autocomplete [search]="lookups.searchItems" [display]="itemLabel" [detail]="itemDetail" [(selected)]="item" ariaLabel="Product" />
          </erp-form-field>
        }
        <erp-form-field label="Code" [required]="true"><erp-input [(value)]="fCode" ariaLabel="Routing code" placeholder="R-TABLE" /></erp-form-field>
        <erp-form-field label="Name"><erp-input [(value)]="fName" ariaLabel="Routing name" placeholder="Cut and assemble" /></erp-form-field>
      </div>
      <div class="wide steps"><table class="erp-table" aria-label="Steps">
        <thead><tr><th>Step</th><th>Work center</th><th>What is done</th><th class="num">Setup min</th><th class="num">Min per unit</th><th></th></tr></thead>
        <tbody>
          @for (s of steps(); track $index; let i = $index) {
            <tr>
              <td>{{ (i + 1) * 10 }}</td>
              <td><erp-select [options]="centerOptions()" [value]="s.work_center_id" (valueChange)="patch(i, { work_center_id: $event })" [ariaLabel]="'Work center step ' + (i + 1)" /></td>
              <td><erp-input [value]="s.description" (valueChange)="patch(i, { description: $event })" [ariaLabel]="'What is done step ' + (i + 1)" /></td>
              <td class="num"><erp-decimal-input [value]="s.setup" (valueChange)="patch(i, { setup: $event })" [precision]="2" [ariaLabel]="'Setup step ' + (i + 1)" /></td>
              <td class="num"><erp-decimal-input [value]="s.run" (valueChange)="patch(i, { run: $event })" [precision]="2" [ariaLabel]="'Run step ' + (i + 1)" /></td>
              <td>@if (steps().length > 1) {<button erp-button size="sm" variant="ghost" type="button" (click)="remove(i)">Remove</button>}</td>
            </tr>
          }
        </tbody>
      </table></div>
      <p><button erp-button size="sm" type="button" data-add-step (click)="addStep()">Add step</button></p>
      @if (was()) {<p class="muted">Work orders already made keep the steps they were made with.</p>}
      @if (fError()) {<div class="note note-danger" role="alert">{{ fError() }}</div>}
      <div dialog-footer>
        <button erp-button type="button" (click)="formOpen.set(false)">Go back</button>
        <button erp-button variant="primary" type="button" data-save-routing [loading]="busy()" (click)="save()">Save routing</button>
      </div>
    </erp-dialog>
  `,
  styles: `
    .wide { overflow-x: auto; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 200px), 1fr)); gap: var(--sp-3) var(--sp-4); }
    .steps { margin-block-start: var(--sp-4); }
    .steps table { min-width: 720px; }
    .steps td:nth-child(2) { width: 200px; }
    .steps .num { width: 110px; }
  `,
})
export class RoutingsPage {
  private readonly api = inject(ShopfloorApi);
  protected readonly lookups = inject(LookupApi);
  private readonly ctx = inject(ContextStore);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);
  protected readonly canCreate = this.auth.can('mfg.routing.create');
  protected readonly canEdit = this.auth.can('mfg.routing.edit');
  protected readonly itemLabel = itemLabel;
  protected readonly itemDetail = itemDetail;

  protected readonly rows = signal<Routing[]>([]);
  protected readonly centers = signal<WorkCenter[]>([]);
  protected readonly centerOptions = computed(() => this.centers().filter((c) => c.is_active || this.was()?.operations.some((o) => o.work_center_id === c.id)).map((c) => ({ value: c.id, label: `${c.name} (${c.code})` })));
  protected readonly error = signal<ProblemDetails | null>(null);
  protected readonly loading = signal(true);
  protected readonly busy = signal(false);
  protected readonly formOpen = signal(false);
  protected readonly item = signal<ItemRef | null>(null);
  /** The routing being changed; null while adding one. */
  protected readonly was = signal<Routing | null>(null);
  protected readonly fCode = signal('');
  protected readonly fName = signal('');
  protected readonly steps = signal<StepRow[]>([blankStep()]);
  protected readonly fError = signal('');

  constructor() {
    effect(() => {
      if (this.ctx.companyId()) untracked(() => this.load());
    });
  }

  protected load(): void {
    this.error.set(null);
    this.api.workCenters().subscribe({ next: (c) => this.centers.set(c), error: (e: unknown) => this.error.set(toProblem(e)) });
    this.api.routings().subscribe({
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

  protected qty(v: string): string {
    return trimZeros(v);
  }

  protected forTen(o: RoutingOp): string {
    return trimZeros(String(Number(o.setup_minutes) + Number(o.run_minutes_per_unit) * 10)) + ' min';
  }

  protected patch(i: number, p: Partial<StepRow>): void {
    this.steps.update((s) => s.map((x, j) => (j === i ? { ...x, ...p } : x)));
  }

  protected addStep(): void {
    this.steps.update((s) => [...s, blankStep()]);
  }

  protected remove(i: number): void {
    this.steps.update((s) => s.filter((_, j) => j !== i));
  }

  protected start(r?: Routing): void {
    this.was.set(r ?? null);
    this.item.set(null);
    this.fCode.set(r?.code ?? '');
    this.fName.set(r?.name ?? '');
    this.steps.set(r ? r.operations.map((o) => ({ work_center_id: o.work_center_id, description: o.description, setup: trimZeros(o.setup_minutes), run: trimZeros(o.run_minutes_per_unit) })) : [blankStep()]);
    this.fError.set('');
    this.formOpen.set(true);
  }

  protected save(): void {
    const was = this.was();
    const p = routingProblem(!!was || !!this.item(), this.fCode(), this.steps());
    if (p) return this.fError.set(p);
    const code = this.fCode().trim().toUpperCase();
    this.busy.set(true);
    const body = { code, name: this.fName().trim() || code, operations: routingOps(this.steps()) };
    const saved: Observable<unknown> = was ? this.api.changeRouting(was.id, { ...body, version: was.version }) : this.api.createRouting({ ...body, item_id: this.item()!.id });
    saved.subscribe({
      next: () => {
        this.busy.set(false);
        this.formOpen.set(false);
        this.toast.success(`Routing ${code} saved`, was ? undefined : 'Name it on the product’s recipe so work orders use it.');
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
