import { ChangeDetectionStrategy, Component, WritableSignal, effect, inject, signal, untracked } from '@angular/core';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ApiClient } from '../../core/http/api-client';
import { ToastService } from '../../core/notify/toast.service';
import { LookupApi, PartyRef, partyDetail, partyLabel } from '../../shared/data/lookup.api';
import {
  AutocompleteComponent,
  BadgeComponent,
  ButtonComponent,
  CardComponent,
  DialogComponent,
  ErrorStateComponent,
  FormFieldComponent,
  InputComponent,
  PageHeaderComponent,
  SelectComponent,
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
    ErrorStateComponent,
    FormFieldComponent,
    InputComponent,
    PageHeaderComponent,
    SelectComponent,
  ],
  template: `
    <erp-page-header title="Warranty claims" subtitle="Units taken in for repair: send them to the vendor and hand them back">
      @if (canCreate) {<button erp-button variant="primary" type="button" data-new-claim (click)="start()">Take a unit in</button>}
    </erp-page-header>
    <erp-card [flush]="true">
      <div class="bar">
        <erp-select [options]="statusOptions" [value]="status()" (valueChange)="status.set($event ?? '')" ariaLabel="Show claims" />
        <erp-input [value]="q()" (valueChange)="q.set($event)" placeholder="IMEI, claim number or customer" ariaLabel="Find a claim" />
      </div>
      @if (error(); as err) {
        <erp-error-state [problem]="err" (retry)="load()" />
      } @else {
        <table class="erp-table" aria-label="Warranty claims">
          <thead><tr><th>No.</th><th>Received</th><th>Unit</th><th>Customer</th><th>Problem</th><th>Warranty</th><th>Stage</th><th></th></tr></thead>
          <tbody>
            @for (c of rows(); track c.id) {
              <tr [attr.data-claim]="c.doc_no">
                <td>{{ c.doc_no }}</td>
                <td>{{ c.received_on }}</td>
                <td>{{ c.item_name }}<br /><span class="muted">{{ c.serial_no }}</span></td>
                <td>{{ c.customer_name || 'Walk-in' }}@if (c.invoice_no) {<br /><span class="muted">{{ c.invoice_no }}</span>}</td>
                <td>{{ c.problem }}</td>
                <td><erp-badge [tone]="c.in_warranty ? 'success' : 'warning'">{{ c.in_warranty ? 'In warranty' : 'Out of warranty' }}</erp-badge></td>
                <td>{{ stage(c) }}</td>
                <td class="acts">
                  @if (canEdit) {
                    @if (c.status === 'received') {
                      <button erp-button size="sm" type="button" data-send (click)="openSend(c)">Send to vendor</button>
                    }
                    @if (c.status === 'received' || c.status === 'at_vendor') {
                      <button erp-button size="sm" type="button" data-back (click)="openBack(c)">Came back</button>
                    }
                    @if (c.status === 'ready') {
                      <button erp-button size="sm" variant="primary" type="button" data-deliver (click)="deliver(c)">Hand back</button>
                    }
                    @if (c.status === 'received') {
                      <button erp-button size="sm" type="button" (click)="cancel(c)">Close</button>
                    }
                  }
                </td>
              </tr>
            } @empty {
              <tr><td colspan="8" class="muted">No warranty claims here. When a customer brings a unit back for repair, take it in by its IMEI or serial number.</td></tr>
            }
          </tbody>
        </table>
      }
    </erp-card>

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
    .bar {
      display: flex;
      gap: var(--sp-3);
      padding: var(--sp-3);
      max-width: 640px;
    }
    .acts {
      display: flex;
      gap: var(--sp-2);
      justify-content: flex-end;
      flex-wrap: wrap;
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
