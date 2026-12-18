import { ChangeDetectionStrategy, Component, effect, inject, input, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { toProblem } from '../../core/errors/problem';
import { newIdempotencyKey } from '../../core/http/interceptors';
import { ToastService } from '../../core/notify/toast.service';
import { LookupApi, PartyRef, partyDetail, partyLabel } from '../../shared/data/lookup.api';
import {
  AutocompleteComponent,
  ButtonComponent,
  CardComponent,
  DecimalInputComponent,
  FormFieldComponent,
  InputComponent,
  LineColumn,
  LineGridComponent,
  LineRow,
  PageHeaderComponent,
  newRowId,
} from '../../shared/ui';
import { dec, formatMoney } from '../../shared/util/decimal';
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
  imports: [RouterLink, AutocompleteComponent, ButtonComponent, CardComponent, DecimalInputComponent, FormFieldComponent, InputComponent, LineGridComponent, PageHeaderComponent],
  template: `
    <erp-page-header [title]="id() ? 'Edit project' : 'New project'" subtitle="The contract, the budget and the work the customer pays for.">
      <a erp-button [routerLink]="id() ? ['/projects', id()] : ['/projects']">Go back</a>
    </erp-page-header>
    <erp-card>
      <div class="doc-head">
        <erp-form-field label="Code" [required]="true"><erp-input [(value)]="code" ariaLabel="Code" /></erp-form-field>
        <erp-form-field label="Name" [required]="true"><erp-input [(value)]="name" ariaLabel="Name" /></erp-form-field>
        <erp-form-field label="Customer" hint="Who is billed for the work.">
          <erp-autocomplete [search]="lookups.searchCustomers" [display]="partyLabel" [detail]="partyDetail" [(selected)]="customer" ariaLabel="Customer" />
        </erp-form-field>
        <erp-form-field label="Contract value"><erp-decimal-input [(value)]="contract" [precision]="2" ariaLabel="Contract value" /></erp-form-field>
        <erp-form-field label="Retention %" hint="Held back from every bill until the work is accepted.">
          <erp-decimal-input [(value)]="retention" [precision]="2" ariaLabel="Retention %" />
        </erp-form-field>
      </div>
      <h3>Budget</h3>
      <div class="doc-head">
        <erp-form-field label="Materials"><erp-decimal-input [(value)]="bMaterial" [precision]="2" ariaLabel="Budget materials" /></erp-form-field>
        <erp-form-field label="Labour"><erp-decimal-input [(value)]="bLabor" [precision]="2" ariaLabel="Budget labour" /></erp-form-field>
        <erp-form-field label="Subcontractors"><erp-decimal-input [(value)]="bSub" [precision]="2" ariaLabel="Budget subcontractors" /></erp-form-field>
        <erp-form-field label="Other"><erp-decimal-input [(value)]="bOther" [precision]="2" ariaLabel="Budget other" /></erp-form-field>
      </div>
      <h3>Bill of quantities</h3>
      <p class="muted">The work the customer pays for, by quantity. Progress bills are made from these lines.</p>
      <erp-line-grid [columns]="columns" [rows]="boq()" (rowsChange)="boq.set($event)" [newRow]="newBoq" />
      @if (error()) {<p class="err" role="alert">{{ error() }}</p>}
      <div class="foot">
        <button erp-button variant="primary" type="button" data-save-project [loading]="busy()" (click)="save()">Save</button>
      </div>
    </erp-card>
  `,
  styles: `
    h3 { margin: var(--sp-4) 0 var(--sp-2); font-size: 14px; }
    .err { color: var(--danger); margin: var(--sp-2) 0; }
    .foot { display: flex; justify-content: flex-end; margin-top: var(--sp-3); }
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
  protected readonly customer = signal<PartyRef | null>(null);
  protected readonly contract = signal('');
  protected readonly retention = signal('');
  protected readonly bMaterial = signal('');
  protected readonly bLabor = signal('');
  protected readonly bSub = signal('');
  protected readonly bOther = signal('');
  protected readonly boq = signal<BoqRow[]>([blankBoq()]);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  private loaded: Project | null = null;
  private key = newIdempotencyKey();

  constructor() {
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
    const body: ProjectInput = {
      code: this.code().trim(),
      name: this.name().trim(),
      customer_id: this.customer()?.id,
      warehouse_id: this.loaded?.warehouse_id,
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
