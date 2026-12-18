import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ApiClient } from '../../core/http/api-client';
import { ToastService } from '../../core/notify/toast.service';
import { ButtonComponent, CardComponent, ErrorStateComponent, FormFieldComponent, InputComponent, PageHeaderComponent, SelectComponent } from '../../shared/ui';
import { CustomerGroup, PartiesApi } from '../parties/parties.api';

/** Problem with a new group, or null. */
export function groupProblem(code: string, name: string): string | null {
  if (!code.trim()) return 'Give the group a code.';
  if (!name.trim()) return 'Give the group a name.';
  return null;
}

/**
 * Settings → Customer Groups (X2, ADR-0049): Retailers, Wholesalers, Distributors… A customer is put in a group on
 * the customer screen; trade schemes (Settings → Promotions) can be limited to groups.
 */
@Component({
  selector: 'erp-customer-groups-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonComponent, CardComponent, ErrorStateComponent, FormFieldComponent, InputComponent, PageHeaderComponent, SelectComponent],
  template: `
    <erp-page-header title="Customer Groups" subtitle="Group customers so trade schemes and prices can follow the group" />
    @if (error(); as err) {
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else {
      <div class="doc-stack">
        @if (canEdit) {
          <erp-card title="Add or rename a group">
            <div class="row">
              <erp-form-field label="Code" hint="Saving an existing code renames that group."><erp-input [(value)]="code" ariaLabel="Group code" /></erp-form-field>
              <erp-form-field label="Name"><erp-input [(value)]="name" ariaLabel="Group name" (enter)="save()" /></erp-form-field>
              @if (priceLists().length) {
                <erp-form-field label="Price list" hint="What this group pays."><erp-select [options]="priceListOptions()" [(value)]="priceList" ariaLabel="Group price list" /></erp-form-field>
              }
              <button erp-button variant="primary" type="button" data-save-group [loading]="busy()" (click)="save()">Save group</button>
            </div>
            @if (formError()) {<p class="err" role="alert">{{ formError() }}</p>}
          </erp-card>
        }
        <erp-card [flush]="true">
          <table class="erp-table" aria-label="Customer groups">
            <thead><tr><th>Code</th><th>Name</th><th>Price list</th><th></th></tr></thead>
            <tbody>
              @for (g of groups(); track g.id) {
                <tr>
                  <td>{{ g.code }}</td>
                  <td>{{ g.name }}</td>
                  <td>{{ priceListName(g.price_list_id) }}</td>
                  <td class="acts">
                    @if (canEdit) {<button erp-button size="sm" type="button" (click)="edit(g)">Rename</button>}
                    @if (canDelete) {<button erp-button size="sm" variant="danger" type="button" (click)="remove(g)">Delete</button>}
                  </td>
                </tr>
              } @empty {
                <tr><td colspan="4" class="muted">No groups yet.</td></tr>
              }
            </tbody>
          </table>
        </erp-card>
      </div>
    }
  `,
  styles: `
    .row { display: flex; gap: var(--sp-3); align-items: flex-end; flex-wrap: wrap; }
    .acts { display: flex; gap: var(--sp-2); justify-content: flex-end; }
    .err { color: var(--danger); }
  `,
})
export class CustomerGroupsPage {
  private readonly api = inject(PartiesApi);
  private readonly http = inject(ApiClient);
  private readonly toast = inject(ToastService);
  private readonly ctx = inject(ContextStore);
  private readonly auth = inject(AuthStore);
  protected readonly canEdit = this.auth.can('core.customer.edit');
  protected readonly canDelete = this.auth.can('core.customer.delete');
  protected readonly groups = signal<CustomerGroup[]>([]);
  protected readonly error = signal<ProblemDetails | null>(null);
  protected readonly code = signal('');
  protected readonly name = signal('');
  protected readonly priceList = signal<string | null>('');
  protected readonly priceLists = signal<{ id: string; name: string; kind: string }[]>([]);
  protected readonly priceListOptions = computed(() => [{ value: '', label: 'Normal prices' }, ...this.priceLists().map((l) => ({ value: l.id, label: l.name }))]);
  protected readonly formError = signal('');
  protected readonly busy = signal(false);

  constructor() {
    effect(() => {
      if (this.ctx.companyId()) untracked(() => this.load());
    });
  }

  protected priceListName(id: string | null): string {
    return this.priceLists().find((l) => l.id === id)?.name ?? (id ? '' : 'Normal prices');
  }

  protected load(): void {
    this.error.set(null);
    if (this.auth.can('inventory.price_list.view')) {
      this.http.get<{ items: { id: string; name: string; kind: string }[] | null }>('/inventory/price-lists', undefined, { silent: true }).subscribe({
        next: (r) => this.priceLists.set((r.items ?? []).filter((l) => l.kind === 'sale')),
        error: () => this.priceLists.set([]),
      });
    }
    this.api.customerGroups().subscribe({ next: (g) => this.groups.set(g), error: (e: unknown) => this.error.set(toProblem(e)) });
  }

  protected edit(g: CustomerGroup): void {
    this.code.set(g.code);
    this.name.set(g.name);
    this.priceList.set(g.price_list_id ?? '');
    this.formError.set('');
  }

  protected save(): void {
    const p = groupProblem(this.code(), this.name());
    if (p) return this.formError.set(p);
    this.busy.set(true);
    const existing = this.groups().find((g) => g.code === this.code().trim().toUpperCase());
    this.api.saveCustomerGroup({ code: this.code().trim(), name: this.name().trim(), price_list_id: (this.priceLists().length ? this.priceList() : existing?.price_list_id) || null }).subscribe({
      next: (g) => {
        this.busy.set(false);
        this.code.set('');
        this.name.set('');
        this.priceList.set('');
        this.formError.set('');
        this.toast.success(`${g.name} saved`);
        this.load();
      },
      error: (e: unknown) => {
        this.busy.set(false);
        const pr = toProblem(e);
        this.formError.set(pr.detail || pr.title);
      },
    });
  }

  protected remove(g: CustomerGroup): void {
    this.api.deleteCustomerGroup(g.id).subscribe({
      next: () => {
        this.toast.success(`${g.name} deleted`);
        this.load();
      },
      error: (e: unknown) => this.toast.error('Not deleted', toProblem(e).detail),
    });
  }
}
