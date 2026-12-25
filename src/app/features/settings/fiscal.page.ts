import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { AuthStore } from '../../core/auth/auth.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ApiClient } from '../../core/http/api-client';
import { ToastService } from '../../core/notify/toast.service';
import { BadgeComponent, ButtonComponent, CardComponent, FormActionsComponent, FormFieldComponent, FormSectionComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent, SelectComponent } from '../../shared/ui';
import { clean } from '../../shared/util/body';

/** pos.FiscalSettings */
export interface FiscalSettings {
  provider: string;
  endpoint: string;
  pos_id: string;
  seller_name: string;
  seller_tax_id: string;
  is_active: boolean;
  has_credentials: boolean;
  version: number;
}

/** pos.FiscalSubmission */
export interface FiscalSubmission {
  id: string;
  doc_no: string;
  doc_date: string;
  status: 'pending' | 'submitted' | 'failed';
  attempts: number;
  fiscal_no: string;
  last_error: string;
}

export const FISCAL_PROVIDERS = [
  { value: 'fbr', label: 'FBR (Pakistan)' },
  { value: 'zatca', label: 'ZATCA (Saudi Arabia)' },
  { value: 'mock', label: 'Test mode (nothing is sent)' },
];

/** What stops the fiscal settings from being saved, or null. Mirrors the server's rules. */
export function fiscalProblem(s: { provider: string; endpoint: string; pos_id: string; is_active: boolean }, credentials: string, hasCredentials: boolean): string | null {
  if (s.provider === 'fbr' && !/^\d+$/.test(s.pos_id.trim())) return 'Give the POS ID: the number FBR registered for this point of sale.';
  if (s.provider === 'zatca' && !s.endpoint.trim()) return 'ZATCA needs the API address (simulation or production).';
  if (s.endpoint.trim() && !/^https?:\/\/\S+$/.test(s.endpoint.trim())) return 'The API address must start with http:// or https://.';
  if (s.is_active && s.provider !== 'mock' && !credentials.trim() && !hasCredentials) return 'Give the access token before switching it on.';
  return null;
}

/**
 * Settings → Fiscal Devices (C6): send every receipt to the tax authority (FBR in Pakistan, ZATCA in Saudi
 * Arabia) and print its fiscal number and QR code. Receipts are sent in the background; the list shows what is
 * waiting or failed, with a button to send again.
 */
@Component({
  selector: 'erp-fiscal-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, BadgeComponent, ButtonComponent, CardComponent, FormActionsComponent, FormFieldComponent, FormSectionComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent, SelectComponent],
  template: `
    <erp-page-header title="Fiscal devices" subtitle="Report every receipt to the tax authority and print its fiscal number" />
    <div class="doc-stack">
    <erp-problem-note [problem]="problem()" />
    <erp-card [flush]="true">
      <erp-form-section title="Tax authority" help="Who receives your receipts, and who you are to them.">
        <erp-form-field label="Tax authority"><erp-select [options]="providers" [(value)]="provider" [disabled]="!canEdit" ariaLabel="Tax authority" /></erp-form-field>
        <erp-form-field label="POS ID" [hint]="provider() === 'fbr' ? 'The number FBR gave this point of sale.' : ''"><erp-input [(value)]="posId" [disabled]="!canEdit" ariaLabel="POS ID" /></erp-form-field>
        <erp-form-field label="Business name"><erp-input [(value)]="sellerName" [disabled]="!canEdit" ariaLabel="Business name" /></erp-form-field>
        <erp-form-field label="Tax number" hint="NTN or VAT number."><erp-input [(value)]="sellerTaxId" [disabled]="!canEdit" ariaLabel="Tax number" /></erp-form-field>
      </erp-form-section>
      <erp-form-section title="Connection" help="The authority's address and the token it gave you.">
        <erp-form-field label="API address" hint="Empty uses the authority's normal address."><erp-input [(value)]="endpoint" [disabled]="!canEdit" ariaLabel="API address" /></erp-form-field>
        <erp-form-field label="Access token" [hint]="hasCredentials() ? 'A token is saved. Type a new one to replace it.' : 'From the tax authority. It is stored sealed and never shown again.'">
          <erp-input type="password" [(value)]="credentials" [disabled]="!canEdit" ariaLabel="Access token" />
        </erp-form-field>
        <div class="full line"><button class="sw" type="button" role="switch" data-fiscal-active aria-labelledby="fis-on" [attr.aria-checked]="active()" [disabled]="!canEdit" (click)="active.set(!active())"><i></i></button><span id="fis-on">Send receipts to the tax authority</span></div>
      </erp-form-section>
    </erp-card>
    @if (canEdit) {
      <erp-form-actions><button erp-button variant="primary" type="button" data-save-fiscal [loading]="busy()" (click)="save()">Save</button></erp-form-actions>
    }

    <erp-card title="Receipts sent" [flush]="true">
      <div class="scroll"><table class="erp-table" aria-label="Fiscal submissions">
        <thead><tr><th>Receipt</th><th>Date</th><th>Status</th><th>Fiscal number</th><th class="num">Tries</th><th>Problem</th><th></th></tr></thead>
        <tbody>
          @for (s of submissions(); track s.id) {
            <tr>
              <td>{{ s.doc_no }}</td>
              <td>{{ s.doc_date | date: 'mediumDate' }}</td>
              <td><erp-badge [tone]="s.status === 'submitted' ? 'success' : s.status === 'failed' ? 'danger' : 'warning'">{{ statusLabel(s.status) }}</erp-badge></td>
              <td>{{ s.fiscal_no }}</td>
              <td class="num">{{ s.attempts }}</td>
              <td>{{ s.last_error }}</td>
              <td>@if (canEdit && s.status !== 'submitted') {<button erp-button size="sm" type="button" data-retry-fiscal (click)="retry(s)">Send again</button>}</td>
            </tr>
          } @empty {
            <tr><td colspan="7" class="muted">No receipt has been sent yet.</td></tr>
          }
        </tbody>
      </table></div>
    </erp-card>
    </div>
  `,
  styles: `
    .line {
      display: flex;
      align-items: center;
      gap: var(--sp-3);
      font-weight: 550;
    }
    .scroll {
      overflow-x: auto;
    }
  `,
})
export class FiscalPage {
  private readonly api = inject(ApiClient);
  private readonly toast = inject(ToastService);
  protected readonly canEdit = inject(AuthStore).can('pos.fiscal.manage');
  protected readonly providers = FISCAL_PROVIDERS;

  protected readonly provider = signal<string | null>('fbr');
  protected readonly posId = signal('');
  protected readonly sellerName = signal('');
  protected readonly sellerTaxId = signal('');
  protected readonly endpoint = signal('');
  protected readonly credentials = signal('');
  protected readonly active = signal(false);
  protected readonly hasCredentials = signal(false);
  private version = 0;
  protected readonly submissions = signal<FiscalSubmission[]>([]);
  protected readonly busy = signal(false);
  protected readonly problem = signal<ProblemDetails | null>(null);

  constructor() {
    // 404 = not set up yet: the form stays empty and saving creates the settings.
    this.api.get<FiscalSettings>('/pos/fiscal/settings', undefined, { silent: true }).subscribe({ next: (s) => this.show(s), error: () => undefined });
    this.loadSubmissions();
  }

  private show(s: FiscalSettings): void {
    this.provider.set(s.provider);
    this.posId.set(s.pos_id);
    this.sellerName.set(s.seller_name);
    this.sellerTaxId.set(s.seller_tax_id);
    this.endpoint.set(s.endpoint);
    this.active.set(s.is_active);
    this.hasCredentials.set(s.has_credentials);
    this.credentials.set('');
    this.version = s.version;
  }

  private loadSubmissions(): void {
    this.api.get<{ items: FiscalSubmission[] | null }>('/pos/fiscal/submissions', undefined, { silent: true }).subscribe({ next: (r) => this.submissions.set(r.items ?? []), error: () => this.submissions.set([]) });
  }

  protected statusLabel(s: string): string {
    return s === 'submitted' ? 'Sent' : s === 'failed' ? 'Failed' : 'Waiting';
  }

  protected save(): void {
    const body = { provider: this.provider() ?? 'fbr', endpoint: this.endpoint().trim(), pos_id: this.posId().trim(), seller_name: this.sellerName().trim(), seller_tax_id: this.sellerTaxId().trim(), is_active: this.active() };
    const p = fiscalProblem(body, this.credentials(), this.hasCredentials());
    if (p) return this.problem.set({ title: p, status: 0, code: 'form' });
    this.busy.set(true);
    this.problem.set(null);
    // `clean` drops empty text; an empty token is left out, which keeps the stored one.
    this.api.put<FiscalSettings>('/pos/fiscal/settings', { ...clean({ ...body, credentials: this.credentials().trim() }), is_active: body.is_active, version: this.version }, { silent: true }).subscribe({
      next: (s) => {
        this.busy.set(false);
        this.show(s);
        this.toast.success('Saved', s.is_active ? 'Receipts are now sent to the tax authority.' : 'Receipts are not sent until you switch it on.');
      },
      error: (e: unknown) => {
        this.busy.set(false);
        this.problem.set(toProblem(e));
      },
    });
  }

  protected retry(s: FiscalSubmission): void {
    this.api.post<FiscalSubmission>(`/pos/fiscal/submissions/${s.id}/retry`, {}, { silent: true }).subscribe({
      next: (r) => {
        this.toast.success(r.status === 'submitted' ? `${r.doc_no} sent` : `${r.doc_no} will be sent again`);
        this.loadSubmissions();
      },
      error: (e: unknown) => this.toast.error('Could not send', toProblem(e).detail),
    });
  }
}
