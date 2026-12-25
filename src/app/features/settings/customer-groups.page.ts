import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ApiClient } from '../../core/http/api-client';
import { ToastService } from '../../core/notify/toast.service';
import { ButtonComponent, CardComponent, DialogComponent, EmptyStateComponent, ErrorStateComponent, FormFieldComponent, IconComponent, InputComponent, PageHeaderComponent, SelectComponent } from '../../shared/ui';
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
  imports: [ButtonComponent, CardComponent, DialogComponent, EmptyStateComponent, ErrorStateComponent, FormFieldComponent, IconComponent, InputComponent, PageHeaderComponent, SelectComponent],
  template: `
    <erp-page-header title="Customer groups" subtitle="Group customers so trade schemes and prices can follow the group">
      @if (canEdit) {<button erp-button variant="primary" type="button" data-new-group (click)="edit(null)"><erp-icon name="plus" [size]="16" />New group</button>}
    </erp-page-header>
    @if (error(); as err) {
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else {
      <erp-card [flush]="true"><div class="scroll">
        <table class="erp-table" aria-label="Customer groups">
          <thead><tr><th>Code</th><th>Name</th><th>Price list</th><th></th></tr></thead>
          <tbody>
            @for (g of groups(); track g.id) {
              <tr>
                <td>{{ g.code }}</td>
                <td><strong>{{ g.name }}</strong></td>
                <td>{{ priceListName(g.price_list_id) }}</td>
                <td><div class="acts">
                  @if (canEdit) {<button erp-button size="sm" type="button" (click)="edit(g)">Edit</button>}
                  @if (canDelete) {<button erp-button size="sm" variant="ghost" type="button" (click)="removing.set(g)">Delete</button>}
                </div></td>
              </tr>
            } @empty {
              <tr><td colspan="4">
                <erp-empty-state title="No groups yet" message="For example retailers, wholesalers and distributors. Put a customer in a group on the customer screen.">
                  @if (canEdit) {<button erp-button variant="primary" type="button" (click)="edit(null)">New group</button>}
                </erp-empty-state>
              </td></tr>
            }
          </tbody>
        </table>
      </div></erp-card>
    }

    <erp-dialog [title]="editing() ? 'Edit ' + editing()!.name : 'New customer group'" [side]="true" width="420px" [(visible)]="open">
      <div class="fields">
        @if (editing()) {
          <erp-form-field label="Code"><span class="fixed">{{ code() }}</span></erp-form-field>
        } @else {
          <erp-form-field label="Code" [required]="true" hint="Short, for example RET. It cannot be changed later."><erp-input [(value)]="code" ariaLabel="Group code" /></erp-form-field>
        }
        <erp-form-field label="Name" [required]="true"><erp-input [(value)]="name" ariaLabel="Group name" (enter)="save()" /></erp-form-field>
        @if (priceLists().length) {
          <erp-form-field label="Price list" hint="What this group pays."><erp-select [options]="priceListOptions()" [(value)]="priceList" ariaLabel="Group price list" /></erp-form-field>
        }
      </div>
      @if (formError()) {<div class="note note-danger" role="alert">{{ formError() }}</div>}
      <div dialog-footer class="foot">
        <button erp-button type="button" (click)="open.set(false)">Go back</button>
        <button erp-button variant="primary" type="button" data-save-group [loading]="busy()" (click)="save()">Save group</button>
      </div>
    </erp-dialog>

    <erp-dialog [title]="'Delete ' + (removing()?.name ?? '') + '?'" [visible]="!!removing()" (visibleChange)="$event || removing.set(null)">
      <p>Customers in this group lose its price list and trade schemes.</p>
      <div dialog-footer class="foot">
        <button erp-button type="button" (click)="removing.set(null)">Go back</button>
        <button erp-button variant="danger" type="button" (click)="remove(removing()!)">Delete group</button>
      </div>
    </erp-dialog>
  `,
  styles: `
    .acts, .foot { display: flex; gap: var(--sp-2); justify-content: flex-end; }
    .fields { display: grid; gap: var(--sp-4); }
    .fixed { font-weight: 600; }
    .note { margin-top: var(--sp-4); }
    .scroll { overflow-x: auto; }
    @media (max-width: 720px) { .scroll > table { min-width: 620px; } }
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
  protected readonly open = signal(false);
  protected readonly editing = signal<CustomerGroup | null>(null);
  protected readonly removing = signal<CustomerGroup | null>(null);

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

  protected edit(g: CustomerGroup | null): void {
    this.editing.set(g);
    this.code.set(g?.code ?? '');
    this.name.set(g?.name ?? '');
    this.priceList.set(g?.price_list_id ?? '');
    this.formError.set('');
    this.open.set(true);
  }

  protected save(): void {
    const p = groupProblem(this.code(), this.name());
    if (p) return this.formError.set(p);
    const existing = this.groups().find((g) => g.code === this.code().trim().toUpperCase());
    // The server saves by code: a new group with a used code would rename the old one.
    if (existing && !this.editing()) return this.formError.set(`${existing.code} is already the code of ${existing.name}.`);
    this.busy.set(true);
    this.api.saveCustomerGroup({ code: this.code().trim(), name: this.name().trim(), price_list_id: (this.priceLists().length ? this.priceList() : existing?.price_list_id) || null }).subscribe({
      next: (g) => {
        this.busy.set(false);
        this.open.set(false);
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
    this.removing.set(null);
    this.api.deleteCustomerGroup(g.id).subscribe({
      next: () => {
        this.toast.success(`${g.name} deleted`);
        this.load();
      },
      error: (e: unknown) => this.toast.error('Not deleted', toProblem(e).detail),
    });
  }
}
