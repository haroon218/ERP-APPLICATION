import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { toProblem } from '../../core/errors/problem';
import { newIdempotencyKey } from '../../core/http/interceptors';
import { ToastService } from '../../core/notify/toast.service';
import { LookupApi, PartyRef, Warehouse, partyDetail, partyLabel, warehouseOptionsFor } from '../../shared/data/lookup.api';
import { AutocompleteComponent, ButtonComponent, CardComponent, DecimalInputComponent, FormActionsComponent, FormFieldComponent, FormSectionComponent, InputComponent, LineColumn, LineGridComponent, LineRow, PageHeaderComponent, SelectComponent, newRowId } from '../../shared/ui';
import { ContextStore } from '../../core/context/context.store';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import { dateOnly, rfc3339 } from '../../shared/util/dates';
import { dec, formatMoney, sum } from '../../shared/util/decimal';
import { trimZeros } from '../../shared/util/doc-lines';
import { Project, ProjectInput, ProjectsApi, projectProblem } from './projects.api';

interface BoqRow extends LineRow {
  id?: string;
  description: string;
  uom: string;
  qty: string;
  rate: string;
}

const blankBoq = (): BoqRow => ({ _id: newRowId(), description: '', uom: '', qty: '', rate: '' });

/**
 * Projects → New project / Edit (X11, ADR-0056): the customer, the contract, the retention percentage both sides
 * hold back, a budget per cost type and the bill of quantities the customer is billed by.
 */
@Component({
  selector: 'erp-project-form-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, AutocompleteComponent, ButtonComponent, CardComponent, DecimalInputComponent, FormFieldComponent, InputComponent, LineGridComponent, PageHeaderComponent, FormActionsComponent, FormSectionComponent, SelectComponent, MoneyPipe],
  template: `
    <erp-page-header [title]="id() ? 'Edit project' : 'New project'" subtitle="The contract, the budget and the work the customer pays for" [back]="id() ? '/projects/' + id() : '/projects'" [backLabel]="id() ? 'Project' : 'Projects'" />
    <div class="doc-stack">
      @if (error()) {<div class="note note-danger" role="alert">{{ error() }}</div>}
      <erp-card [flush]="true">
        <erp-form-section title="Project" help="A short code is used on every entry and report.">
          <erp-form-field label="Code" [required]="true"><erp-input [(value)]="code" placeholder="P-103" ariaLabel="Code" /></erp-form-field>
          <erp-form-field label="Name" [required]="true"><erp-input [(value)]="name" placeholder="e.g. Green Valley Block B" ariaLabel="Name" /></erp-form-field>
          <erp-form-field label="Starts"><erp-input type="date" [(value)]="starts" ariaLabel="Starts" /></erp-form-field>
          <erp-form-field label="Ends"><erp-input type="date" [(value)]="ends" ariaLabel="Ends" /></erp-form-field>
          <erp-form-field label="Material comes from" hint="The warehouse suggested when material is issued."><erp-select [options]="warehouseOptions()" [value]="warehouse()" (valueChange)="warehouse.set($event)" [clearable]="true" placeholder="Choose each time" ariaLabel="Warehouse" /></erp-form-field>
          <erp-form-field label="Note"><erp-input [(value)]="notes" ariaLabel="Note" /></erp-form-field>
        </erp-form-section>
        <erp-form-section title="Contract" help="Retention is held back from every bill, on both sides, until the work is accepted.">
          <erp-form-field label="Customer" hint="Who is billed for the work.">
            <erp-autocomplete [search]="lookups.searchCustomers" [display]="partyLabel" [detail]="partyDetail" [(selected)]="customer" placeholder="Type the customer" ariaLabel="Customer" />
          </erp-form-field>
          <erp-form-field label="Contract value" [hint]="contractHint()"><erp-decimal-input [(value)]="contract" [precision]="2" ariaLabel="Contract value" /></erp-form-field>
          <erp-form-field label="Retention"><erp-decimal-input [(value)]="retention" [precision]="2" suffix="%" ariaLabel="Retention %" /></erp-form-field>
        </erp-form-section>
        <erp-form-section title="Budget" help="What you plan to spend. The project shows cost against it.">
          <erp-form-field label="Materials"><erp-decimal-input [(value)]="bMaterial" [precision]="2" ariaLabel="Budget materials" /></erp-form-field>
          <erp-form-field label="Labour"><erp-decimal-input [(value)]="bLabor" [precision]="2" ariaLabel="Budget labour" /></erp-form-field>
          <erp-form-field label="Subcontractors"><erp-decimal-input [(value)]="bSub" [precision]="2" ariaLabel="Budget subcontractors" /></erp-form-field>
          <erp-form-field label="Other"><erp-decimal-input [(value)]="bOther" [precision]="2" ariaLabel="Budget other" /></erp-form-field>
        </erp-form-section>
      </erp-card>
      <erp-card title="Bill of quantities" subtitle="The work the customer pays for, by quantity. Progress bills are made from these lines." [flush]="true">
        <erp-line-grid [columns]="columns" [rows]="boq()" (rowsChange)="boq.set($event)" [newRow]="newBoq" />
        <div class="sum"><span>Total</span><b>{{ boqTotal() | money }}</b></div>
      </erp-card>
      <erp-form-actions>
        <span form-info>Budget <strong>{{ budgetTotal() | money }}</strong> · planned profit <strong>{{ planned() | money }}</strong></span>
        <a erp-button [routerLink]="id() ? ['/projects', id()] : ['/projects']">Cancel</a>
        <button erp-button variant="primary" type="button" data-save-project [loading]="busy()" (click)="save()">Save project <kbd>Ctrl S</kbd></button>
      </erp-form-actions>
    </div>
  `,
  styles: `
    .doc-stack { max-width: 1040px; }
    .sum { display: flex; justify-content: flex-end; align-items: baseline; gap: var(--sp-4); padding: 12px 18px; border-block-start: 1px solid var(--border); color: var(--text-muted); }
    .sum b { font-size: 18px; color: var(--text); font-variant-numeric: tabular-nums; }
  `,
})
export class ProjectFormPage {
  private readonly api = inject(ProjectsApi);
  protected readonly lookups = inject(LookupApi);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  protected readonly partyLabel = partyLabel;
  protected readonly partyDetail = partyDetail;
  protected readonly newBoq = blankBoq;

  /** Route parameter: the project being edited; empty for a new one. */
  readonly id = input<string>('');

  protected readonly columns: LineColumn<BoqRow>[] = [
    { key: 'description', header: 'Work', type: 'text', placeholder: 'e.g. Foundation concrete' },
    { key: 'uom', header: 'Unit', type: 'text', width: '90px', placeholder: 'm3' },
    { key: 'qty', header: 'Quantity', type: 'decimal', width: '130px', precision: 3 },
    { key: 'rate', header: 'Rate', type: 'decimal', width: '140px', precision: 2 },
    { key: 'amount', header: 'Amount', type: 'readonly', width: '140px', numeric: true, format: (r) => (r.qty && r.rate ? formatMoney(dec(r.qty).times(dec(r.rate))) : '') },
  ];

  protected readonly code = signal('');
  protected readonly name = signal('');
  protected readonly starts = signal('');
  protected readonly ends = signal('');
  protected readonly notes = signal('');
  protected readonly warehouse = signal<string | null>(null);
  private readonly warehouses = signal<Warehouse[]>([]);
  private readonly ctx = inject(ContextStore);
  protected readonly warehouseOptions = computed(() => warehouseOptionsFor(this.warehouses(), this.ctx.branchId()));
  protected readonly customer = signal<PartyRef | null>(null);
  protected readonly contract = signal('');
  protected readonly retention = signal('');
  protected readonly bMaterial = signal('');
  protected readonly bLabor = signal('');
  protected readonly bSub = signal('');
  protected readonly bOther = signal('');
  protected readonly boq = signal<BoqRow[]>([blankBoq()]);
  protected readonly boqTotal = computed(() => sum(this.boq().filter((l) => l.qty && l.rate).map((l) => dec(l.qty).times(dec(l.rate)))).toString());
  protected readonly budgetTotal = computed(() => sum([this.bMaterial(), this.bLabor(), this.bSub(), this.bOther()].map((v) => v || '0')).toString());
  /** The contract, or the bill of quantities while no contract value is given. */
  protected readonly planned = computed(() => dec(this.contract() || this.boqTotal()).minus(dec(this.budgetTotal())).toString());
  protected readonly contractHint = computed(() => (dec(this.boqTotal()).gt(0) && !dec(this.boqTotal()).eq(dec(this.contract() || '0')) ? `The bill of quantities adds up to ${formatMoney(this.boqTotal())}.` : ''));
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  private loaded: Project | null = null;
  private key = newIdempotencyKey();

  constructor() {
    inject(ShortcutService).registerFor(inject(DestroyRef), [{ combo: 'ctrl+s', description: 'Save the project', handler: () => this.save() }]);
    this.lookups.warehouses().subscribe({ next: (w) => this.warehouses.set(w), error: () => undefined });
    effect(() => {
      const id = this.id();
      if (id) untracked(() => this.api.get(id).subscribe({ next: (p) => this.fill(p), error: (e: unknown) => this.error.set(toProblem(e).detail || 'Could not load the project.') }));
    });
  }

  private fill(p: Project): void {
    this.loaded = p;
    this.code.set(p.code);
    this.name.set(p.name);
    this.customer.set(p.customer_id ? ({ id: p.customer_id, code: '', name: p.customer_name, is_customer: true, is_vendor: false } as PartyRef) : null);
    this.starts.set(dateOnly(p.start_date));
    this.ends.set(dateOnly(p.end_date));
    this.notes.set(p.notes ?? '');
    this.warehouse.set(p.warehouse_id);
    this.contract.set(trimZeros(p.contract_value));
    this.retention.set(trimZeros(p.retention_pct));
    this.bMaterial.set(trimZeros(p.budget.material));
    this.bLabor.set(trimZeros(p.budget.labor));
    this.bSub.set(trimZeros(p.budget.subcontract));
    this.bOther.set(trimZeros(p.budget.other));
    const rows = (p.boq ?? []).map((l): BoqRow => ({ _id: newRowId(), id: l.id, description: l.description, uom: l.uom, qty: trimZeros(l.qty), rate: trimZeros(l.rate) }));
    this.boq.set(rows.length ? rows : [blankBoq()]);
  }

  protected save(): void {
    const boq = this.boq().filter((l) => l.description.trim() || l.qty || l.rate);
    const p = projectProblem(this.code(), this.name(), this.retention(), boq);
    if (p) return this.error.set(p);
    if (this.starts() && this.ends() && this.ends() < this.starts()) return this.error.set('The project ends before it starts.');
    if (this.busy()) return;
    const body: ProjectInput = {
      code: this.code().trim(),
      name: this.name().trim(),
      customer_id: this.customer()?.id,
      warehouse_id: this.warehouse(),
      start_date: rfc3339(this.starts()) || undefined,
      end_date: rfc3339(this.ends()) || undefined,
      notes: this.notes().trim() || undefined,
      status: this.loaded?.status,
      contract_value: this.contract() || '0',
      retention_pct: this.retention() || '0',
      budget: { material: this.bMaterial() || '0', labor: this.bLabor() || '0', subcontract: this.bSub() || '0', other: this.bOther() || '0' },
      boq: boq.map((l) => ({ id: l.id, description: l.description.trim(), uom: l.uom.trim(), qty: l.qty, rate: l.rate })),
    };
    this.busy.set(true);
    this.error.set('');
    const id = this.id();
    (id ? this.api.update(id, body) : this.api.create(body, this.key)).subscribe({
      next: (saved) => {
        this.busy.set(false);
        this.toast.success(`${saved.code} saved`, saved.name);
        void this.router.navigate(['/projects', saved.id]);
      },
      error: (e: unknown) => {
        this.busy.set(false);
        const pr = toProblem(e);
        if (pr.status >= 400 && pr.status < 500) this.key = newIdempotencyKey();
        this.error.set(pr.detail || pr.title);
      },
    });
  }
}
