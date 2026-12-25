import { ChangeDetectionStrategy, Component, WritableSignal, effect, inject, signal, untracked } from '@angular/core';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ApiClient } from '../../core/http/api-client';
import { ToastService } from '../../core/notify/toast.service';
import { LookupApi, PartyRef, partyDetail, partyLabel } from '../../shared/data/lookup.api';
import { DayPipe } from '../../shared/pipes/format.pipes';
import {
  AutocompleteComponent,
  BadgeComponent,
  ButtonComponent,
  CardComponent,
  DialogComponent,
  EmptyStateComponent,
  ErrorStateComponent,
  FormFieldComponent,
  InputComponent,
  PageHeaderComponent,
  SelectComponent,
  StatusStepperComponent,
} from '../../shared/ui';

/** inventory.WarrantyClaim (X7, ADR-0052). */
export interface WarrantyClaim {
  id: string;
  doc_no: string;
  serial_id: string;
  serial_no: string;
  item_code: string;
  item_name: string;
  customer_name: string;
  invoice_no: string;
  received_on: string;
  problem: string;
  in_warranty: boolean;
  warranty_until: string | null;
  status: 'received' | 'at_vendor' | 'ready' | 'delivered' | 'cancelled';
  vendor_name: string;
  rma_no: string;
  sent_on: string | null;
  back_on: string | null;
  outcome: '' | 'repaired' | 'replaced' | 'rejected';
  replacement_serial_no: string;
  resolution: string;
  delivered_on: string | null;
}

export const CLAIM_STATUS: Record<WarrantyClaim['status'], string> = {
  received: 'Received',
  at_vendor: 'At the vendor',
  ready: 'Ready to collect',
  delivered: 'Delivered',
  cancelled: 'Closed',
};

/** Problem with the new claim form, or null. */
export function claimProblem(serial: string, problem: string): string | null {
  if (!serial.trim()) return 'Scan or type the IMEI / serial number.';
  if (!problem.trim()) return 'Say what is wrong with the unit.';
  return null;
}

/** Problem with the "what came back" form, or null. */
export function backProblem(outcome: string, newSerial: string): string | null {
  if (!outcome) return 'Choose what came back.';
  if (outcome === 'replaced' && !newSerial.trim()) return 'Scan or type the IMEI / serial of the new unit.';
  return null;
}

/** Where the claim stands, in words: "At the vendor · RMA-000001", "Ready to collect · replaced by IMEI-9". */
export function claimStage(c: WarrantyClaim): string {
  const parts = [CLAIM_STATUS[c.status]];
  if (c.rma_no && c.status === 'at_vendor') parts.push(c.rma_no);
  if (c.outcome === 'replaced') parts.push(`replaced by ${c.replacement_serial_no}`);
  else if (c.outcome) parts.push(c.outcome);
  return parts.join(' · ');
}

/**
 * Stock → Warranty Claims (X7): take a sold unit in for repair, send it to the vendor on an RMA, record what came
 * back (repaired, a new unit, or rejected) and hand it back to the customer.
 */
@Component({
  selector: 'erp-warranty-claims-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AutocompleteComponent,
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    DialogComponent,
    DayPipe,
    EmptyStateComponent,
    ErrorStateComponent,
    FormFieldComponent,
    InputComponent,
    PageHeaderComponent,
    SelectComponent,
    StatusStepperComponent,
  ],
  template: `
    <erp-page-header title="Warranty claims" subtitle="Units taken in for repair: send them to the vendor and hand them back">
      @if (canCreate) {<button erp-button variant="primary" type="button" data-new-claim (click)="start()">Take a unit in</button>}
    </erp-page-header>
    <erp-card [flush]="true">
      <div class="toolbar">
        <erp-select class="filter" [options]="statusOptions" [value]="status()" (valueChange)="status.set($event ?? '')" ariaLabel="Show claims" />
        <erp-input class="search" type="search" [value]="q()" (valueChange)="q.set($event)" placeholder="IMEI, claim number or customer" ariaLabel="Find a claim" />
      </div>
      @if (error(); as err) {
        <erp-error-state [problem]="err" (retry)="load()" />
      } @else if (!rows().length) {
        <erp-empty-state title="No warranty claims here" message="When a customer brings a unit back for repair, take it in by its IMEI or serial number." />
      } @else {
        <div class="scroll"><table class="erp-table" aria-label="Warranty claims">
          <thead><tr><th>Number</th><th>Received</th><th>Unit</th><th>Customer</th><th>Problem</th><th>Warranty</th><th>Stage</th></tr></thead>
          <tbody>
            @for (c of rows(); track c.id) {
              <tr [attr.data-claim]="c.doc_no">
                <td><button class="link" type="button" data-claim-open (click)="show(c)">{{ c.doc_no }}</button></td>
                <td>{{ c.received_on | day }}</td>
                <td>{{ c.item_name }}<br /><span class="muted">{{ c.serial_no }}</span></td>
                <td>{{ c.customer_name || 'Walk-in' }}@if (c.invoice_no) {<br /><span class="muted">{{ c.invoice_no }}</span>}</td>
                <td>{{ c.problem }}</td>
                <td><erp-badge [tone]="c.in_warranty ? 'success' : 'warning'">{{ c.in_warranty ? 'In warranty' : 'Out of warranty' }}</erp-badge></td>
                <td>{{ stage(c) }}</td>
              </tr>
            }
          </tbody>
        </table></div>
      }
    </erp-card>

    <erp-dialog [title]="current()?.doc_no ?? ''" [(visible)]="detailOpen" [side]="true" width="520px">
      @if (current(); as c) {
        <div class="detail" data-claim-detail>
          @if (c.status !== 'cancelled') {<erp-status-stepper [steps]="steps" [current]="names[c.status]" />}
          <dl class="facts">
            <div><dt>Unit</dt><dd>{{ c.item_name }}<br /><span class="muted">{{ c.serial_no }}</span></dd></div>
            <div><dt>Problem</dt><dd>{{ c.problem }}</dd></div>
            <div><dt>Customer</dt><dd>{{ c.customer_name || 'Walk-in' }}</dd></div>
            <div><dt>Sold on</dt><dd>{{ c.invoice_no || 'Not known' }}</dd></div>
            <div><dt>Warranty</dt><dd>{{ c.in_warranty ? 'In warranty' : 'Out of warranty' }}@if (c.warranty_until) {, to {{ c.warranty_until | day }}}</dd></div>
            <div><dt>Taken in</dt><dd>{{ c.received_on | day }}</dd></div>
            @if (c.vendor_name) {<div><dt>Sent to</dt><dd>{{ c.vendor_name }}@if (c.sent_on) {, {{ c.sent_on | day }}}<br /><span class="muted">{{ c.rma_no }}</span></dd></div>}
            @if (c.outcome) {<div><dt>Came back</dt><dd>{{ outcomeText(c) }}@if (c.back_on) {, {{ c.back_on | day }}}</dd></div>}
            @if (c.resolution) {<div><dt>What was done</dt><dd>{{ c.resolution }}</dd></div>}
            @if (c.delivered_on) {<div><dt>Handed back</dt><dd>{{ c.delivered_on | day }}</dd></div>}
          </dl>
        </div>
      }
      <div dialog-footer>
        @if (canEdit ? current() : null; as c) {
          @if (c.status === 'received') {<button erp-button type="button" data-cancel-claim (click)="cancel(c)">Close without repair</button>}
          @if (c.status === 'received') {<button erp-button type="button" data-send (click)="openSend(c)">Send to vendor</button>}
          @if (c.status === 'received' || c.status === 'at_vendor') {<button erp-button variant="primary" type="button" data-back (click)="openBack(c)">Came back</button>}
          @if (c.status === 'ready') {<button erp-button variant="primary" type="button" data-deliver [loading]="busy()" (click)="deliver(c)">Hand back to customer</button>}
        }
      </div>
    </erp-dialog>

    <erp-dialog title="Take a unit in" [(visible)]="newOpen">
      <div class="doc-head">
        <erp-form-field label="IMEI / serial number" [required]="true"><erp-input [(value)]="fSerial" ariaLabel="Claim serial" placeholder="Scan the box" /></erp-form-field>
        <erp-form-field label="What is wrong" [required]="true"><erp-input [(value)]="fProblem" ariaLabel="Claim problem" placeholder="Screen flickers" /></erp-form-field>
      </div>
      <p class="muted">The unit must have been sold. Whether it is in warranty is worked out from its sale date.</p>
      @if (fError()) {<p class="err" role="alert">{{ fError() }}</p>}
      <div dialog-footer>
        <button erp-button type="button" (click)="newOpen.set(false)">Go back</button>
        <button erp-button variant="primary" type="button" data-open-claim [loading]="busy()" (click)="open()">Take in</button>
      </div>
    </erp-dialog>

    <erp-dialog [title]="'Send ' + (current()?.doc_no ?? '') + ' to the vendor'" [(visible)]="sendOpen">
      <erp-form-field label="Vendor" hint="Leave empty for the vendor the unit was bought from">
        <erp-autocomplete [search]="lookups.searchVendors" [display]="partyLabel" [detail]="partyDetail" [(selected)]="fVendor" ariaLabel="RMA vendor" />
      </erp-form-field>
      <erp-form-field label="Note"><erp-input [(value)]="fNote" ariaLabel="RMA note" /></erp-form-field>
      @if (fError()) {<p class="err" role="alert">{{ fError() }}</p>}
      <div dialog-footer>
        <button erp-button type="button" (click)="sendOpen.set(false)">Go back</button>
        <button erp-button variant="primary" type="button" data-confirm-send [loading]="busy()" (click)="send()">Send (RMA)</button>
      </div>
    </erp-dialog>

    <erp-dialog [title]="'What came back for ' + (current()?.doc_no ?? '')" [(visible)]="backOpen">
      <div class="doc-head">
        <erp-form-field label="Outcome" [required]="true"><erp-select [options]="outcomeOptions" [(value)]="fOutcome" ariaLabel="Outcome" /></erp-form-field>
        @if (fOutcome() === 'replaced') {
          <erp-form-field label="New IMEI / serial" [required]="true"><erp-input [(value)]="fNewSerial" ariaLabel="New serial" /></erp-form-field>
        }
        <erp-form-field label="Resolution"><erp-input [(value)]="fNote" ariaLabel="Resolution" placeholder="Display replaced" /></erp-form-field>
      </div>
      @if (fOutcome() === 'replaced') {<p class="muted">The new unit takes over the sale and the warranty of the old one.</p>}
      @if (fError()) {<p class="err" role="alert">{{ fError() }}</p>}
      <div dialog-footer>
        <button erp-button type="button" (click)="backOpen.set(false)">Go back</button>
        <button erp-button variant="primary" type="button" data-confirm-back [loading]="busy()" (click)="back()">Save</button>
      </div>
    </erp-dialog>
  `,
  styles: `
    .scroll {
      overflow-x: auto;
    }
    .link {
      padding: 0;
      border: 0;
      background: none;
      color: var(--primary);
      font: inherit;
      font-weight: 600;
      cursor: pointer;
    }
    .detail {
      display: grid;
      gap: var(--sp-4);
    }
    .err {
      color: var(--danger);
    }
    p.muted,
    span.muted {
      font-size: 13px;
    }
  `,
})
export class WarrantyClaimsPage {
  private readonly api = inject(ApiClient);
  private readonly toast = inject(ToastService);
  private readonly ctx = inject(ContextStore);
  private readonly auth = inject(AuthStore);
  protected readonly lookups = inject(LookupApi);
  protected readonly partyLabel = partyLabel;
  protected readonly partyDetail = partyDetail;
  protected readonly canCreate = this.auth.can('inventory.warranty.create');
  protected readonly canEdit = this.auth.can('inventory.warranty.edit');

  protected readonly statusOptions = [
    { value: 'open', label: 'Open claims' },
    { value: '', label: 'All claims' },
    { value: 'delivered', label: 'Delivered' },
    { value: 'cancelled', label: 'Closed' },
  ];
  protected readonly outcomeOptions = [
    { value: '', label: 'Choose…' },
    { value: 'repaired', label: 'Repaired' },
    { value: 'replaced', label: 'Replaced by a new unit' },
    { value: 'rejected', label: 'Rejected (not covered)' },
  ];

  protected readonly status = signal('open');
  protected readonly q = signal('');
  protected readonly rows = signal<WarrantyClaim[]>([]);
  protected readonly error = signal<ProblemDetails | null>(null);
  protected readonly busy = signal(false);
  protected readonly current = signal<WarrantyClaim | null>(null);

  protected readonly names = CLAIM_STATUS;
  protected readonly detailOpen = signal(false);
  protected readonly steps = (['received', 'at_vendor', 'ready', 'delivered'] as const).map((k) => CLAIM_STATUS[k]);

  protected readonly newOpen = signal(false);
  protected readonly sendOpen = signal(false);
  protected readonly backOpen = signal(false);
  protected readonly fSerial = signal('');
  protected readonly fProblem = signal('');
  protected readonly fVendor = signal<PartyRef | null>(null);
  protected readonly fNote = signal('');
  protected readonly fOutcome = signal('');
  protected readonly fNewSerial = signal('');
  protected readonly fError = signal('');

  constructor() {
    effect(() => {
      this.status();
      this.q();
      if (this.ctx.companyId()) untracked(() => this.load());
    });
  }

  protected load(): void {
    this.error.set(null);
    this.api.list<WarrantyClaim>('/inventory/warranty-claims', { status: this.status(), q: this.q().trim(), limit: 100 }, { silent: true }).subscribe({
      next: (p) => this.rows.set(p.data),
      error: (e: unknown) => this.error.set(toProblem(e)),
    });
  }

  protected stage(c: WarrantyClaim): string {
    return claimStage(c);
  }

  protected outcomeText(c: WarrantyClaim): string {
    return c.outcome === 'replaced' ? `Replaced by ${c.replacement_serial_no}` : c.outcome === 'repaired' ? 'Repaired' : 'Claim rejected';
  }

  /** The claim as it stands now, with everything that happened to it. */
  protected show(c: WarrantyClaim): void {
    this.current.set(c);
    this.detailOpen.set(true);
    this.api.get<WarrantyClaim>(`/inventory/warranty-claims/${c.id}`, undefined, { silent: true }).subscribe({
      next: (d) => this.current()?.id === d.id && this.current.set(d),
      error: (e: unknown) => this.toast.problem(toProblem(e)),
    });
  }

  protected start(): void {
    this.fSerial.set('');
    this.fProblem.set('');
    this.fError.set('');
    this.newOpen.set(true);
  }

  protected open(): void {
    const p = claimProblem(this.fSerial(), this.fProblem());
    if (p) return this.fError.set(p);
    this.run('/inventory/warranty-claims', { serial_no: this.fSerial().trim(), problem: this.fProblem().trim() }, this.newOpen, (c) =>
      this.toast.success(`${c.doc_no}: ${c.item_name} taken in`, c.in_warranty ? 'In warranty.' : 'Out of warranty: the repair is charged.'),
    );
  }

  protected openSend(c: WarrantyClaim): void {
    this.current.set(c);
    this.fVendor.set(null);
    this.fNote.set('');
    this.fError.set('');
    this.detailOpen.set(false);
    this.sendOpen.set(true);
  }

  protected send(): void {
    const c = this.current();
    if (!c) return;
    this.run(`/inventory/warranty-claims/${c.id}/send`, { vendor_id: this.fVendor()?.id, note: this.fNote().trim() || undefined }, this.sendOpen, (r) =>
      this.toast.success(`${r.doc_no} sent to ${r.vendor_name}`, `RMA ${r.rma_no}`),
    );
  }

  protected openBack(c: WarrantyClaim): void {
    this.current.set(c);
    this.fOutcome.set('');
    this.fNewSerial.set('');
    this.fNote.set('');
    this.fError.set('');
    this.detailOpen.set(false);
    this.backOpen.set(true);
  }

  protected back(): void {
    const c = this.current();
    if (!c) return;
    const p = backProblem(this.fOutcome(), this.fNewSerial());
    if (p) return this.fError.set(p);
    const body = { outcome: this.fOutcome(), new_serial_no: this.fOutcome() === 'replaced' ? this.fNewSerial().trim() : undefined, resolution: this.fNote().trim() || undefined };
    this.run(`/inventory/warranty-claims/${c.id}/back`, body, this.backOpen, (r) => this.toast.success(`${r.doc_no} is ready to collect`));
  }

  protected deliver(c: WarrantyClaim): void {
    this.run(`/inventory/warranty-claims/${c.id}/deliver`, {}, null, (r) => this.toast.success(`${r.doc_no} handed back`));
  }

  protected cancel(c: WarrantyClaim): void {
    this.run(`/inventory/warranty-claims/${c.id}/cancel`, {}, null, (r) => this.toast.success(`${r.doc_no} closed`));
  }

  private run(path: string, body: object, dialog: WritableSignal<boolean> | null, done: (c: WarrantyClaim) => void): void {
    this.busy.set(true);
    this.fError.set('');
    this.api.post<WarrantyClaim>(path, body, { silent: true }).subscribe({
      next: (c) => {
        this.busy.set(false);
        dialog?.set(false);
        this.current.set(c);
        this.detailOpen.set(true);
        done(c);
        this.load();
      },
      error: (e: unknown) => {
        this.busy.set(false);
        const pr = toProblem(e);
        if (dialog) this.fError.set(pr.detail || pr.title);
        else this.toast.problem(pr);
      },
    });
  }
}
