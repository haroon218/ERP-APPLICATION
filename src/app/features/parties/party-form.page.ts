import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, input, signal } from '@angular/core';
import { CustomFieldsCardComponent } from '../../shared/data/custom-fields';
import { Router, RouterLink } from '@angular/router';
import { ProblemDetails, fieldErrors, toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import {
  ButtonComponent,
  CardComponent,
  DecimalInputComponent,
  ErrorStateComponent,
  FormFieldComponent,
  InputComponent,
  PageHeaderComponent,
  SelectComponent,
  SkeletonComponent,
} from '../../shared/ui';
import { SalesDocsApi } from '../sales/orders.api';
import { PartiesApi, PartyInput, PaymentTerm, PartyKind, blankParty, partyToInput, validateParty } from './parties.api';

@Component({
  selector: 'erp-party-form-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    CustomFieldsCardComponent,
    RouterLink,
    ButtonComponent,
    CardComponent,
    DecimalInputComponent,
    ErrorStateComponent,
    FormFieldComponent,
    InputComponent,
    PageHeaderComponent,
    SelectComponent,
    SkeletonComponent,
  ],
  template: `
    <erp-page-header [title]="title()">
      @if (id() && isCustomer()) {
        <a erp-button [routerLink]="['/credit/customers', id()]">Khata</a>
      }
      <a erp-button [routerLink]="listLink()">Cancel</a>
      <button erp-button variant="primary" type="button" [loading]="saving()" (click)="save()">Save <kbd>Ctrl S</kbd></button>
    </erp-page-header>

    @if (loadError(); as err) {
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (loading()) {
      <erp-card><erp-skeleton [lines]="6" height="36px" /></erp-card>
    } @else {
      <form class="doc-stack" (submit)="$event.preventDefault(); save()" novalidate>
        @if (saveError(); as p) {
          <div class="note note-danger" role="alert">
            <strong>{{ p.title }}</strong>
            @if (p.detail) {
              <span>{{ p.detail }}</span>
            }
            @if (p.fix) {
              <span>{{ p.fix }}</span>
            }
          </div>
        }
        <erp-card title="Contact">
          <div class="doc-head">
            <erp-form-field label="Name" [required]="true" [error]="errors()['name']">
              <erp-input [value]="v().name" (valueChange)="set('name', $event)" [invalid]="!!errors()['name']" ariaLabel="Name" />
            </erp-form-field>
            <erp-form-field label="Phone" [error]="errors()['phone']">
              <erp-input type="tel" [value]="v().phone" (valueChange)="set('phone', $event)" ariaLabel="Phone" />
            </erp-form-field>
            <erp-form-field label="Email" [error]="errors()['email']">
              <erp-input type="email" [value]="v().email" (valueChange)="set('email', $event)" [invalid]="!!errors()['email']" ariaLabel="Email" />
            </erp-form-field>
            <erp-form-field label="City">
              <erp-input [value]="v().city" (valueChange)="set('city', $event)" ariaLabel="City" />
            </erp-form-field>
            <erp-form-field label="Address">
              <erp-input [value]="v().address" (valueChange)="set('address', $event)" ariaLabel="Address" />
            </erp-form-field>
            <erp-form-field label="Tax number" hint="Leave empty if they have none.">
              <erp-input [value]="v().tax_no" (valueChange)="set('tax_no', $event)" ariaLabel="Tax number" />
            </erp-form-field>
          </div>
        </erp-card>

        <erp-card [title]="isCustomer() ? 'Credit' : 'Payment terms'">
          <div class="doc-head">
            @if (isCustomer()) {
              <erp-form-field label="Credit limit" hint="The most this customer may owe. 0 means no limit." [error]="errors()['credit_limit']">
                <erp-decimal-input [value]="v().credit_limit" (valueChange)="set('credit_limit', $event || '0')" [precision]="2" ariaLabel="Credit limit" />
              </erp-form-field>
              <erp-form-field label="Over the limit" hint="Warn the seller, or stop the sale until a manager allows it.">
                <erp-select [options]="policies" [value]="v().credit_policy" (valueChange)="set('credit_policy', $event ?? 'warn')" ariaLabel="Credit policy" />
              </erp-form-field>
              @if (groups().length) {
                <erp-form-field label="Customer group" hint="Trade schemes for the group apply to this customer.">
                  <erp-select [options]="groups()" [value]="v().customer_group_id ?? ''" (valueChange)="set('customer_group_id', $event ?? '')" ariaLabel="Customer group" />
                </erp-form-field>
              }
              @if (terms().length) {
                <erp-form-field label="Payment term" hint="Choosing a term sets the credit days.">
                  <erp-select [options]="termOptions()" [value]="v().payment_term_id" (valueChange)="setTerm($event ?? '')" ariaLabel="Payment term" />
                </erp-form-field>
              }
              @if (staff().length) {
                <erp-form-field label="Salesperson" hint="Earns the commission on this customer's sales.">
                  <erp-select [options]="staff()" [value]="v().salesperson_id" (valueChange)="set('salesperson_id', $event ?? '')" ariaLabel="Salesperson" />
                </erp-form-field>
              }
            }
            <erp-form-field label="Credit days" [hint]="isCustomer() ? 'Days the customer has to pay a bill.' : 'Days you have to pay a bill.'" [error]="errors()['credit_days']">
              <erp-decimal-input [value]="'' + v().credit_days" (valueChange)="setDays($event)" [precision]="0" [invalid]="!!errors()['credit_days']" ariaLabel="Credit days" />
            </erp-form-field>
          </div>
          <div class="both">
            <label><input type="checkbox" [checked]="v().is_customer" (change)="set('is_customer', $any($event.target).checked)" /> Buys from us (customer)</label>
            <label><input type="checkbox" [checked]="v().is_vendor" (change)="set('is_vendor', $any($event.target).checked)" /> Sells to us (vendor)</label>
          </div>
        </erp-card>
      </form>
      @if (id() && version()) {
        <erp-custom-fields entity="party" [path]="'/core/parties/' + id()" [version]="version()" [custom]="custom()" (saved)="version.set($event.version)" />
      }
    }
  `,
  styles: `
    form {
      max-width: 880px;
    }
    .both {
      display: flex;
      flex-wrap: wrap;
      gap: var(--sp-6);
      margin-top: var(--sp-4);
    }
    .both label {
      display: inline-flex;
      gap: var(--sp-2);
      align-items: center;
    }
  `,
})
export class PartyFormPage {
  private readonly api = inject(PartiesApi);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);

  readonly id = input<string>('');
  readonly kind = input<PartyKind>('customer');

  protected readonly isCustomer = computed(() => this.kind() === 'customer');
  protected readonly listLink = computed(() => `/parties/${this.kind()}s`);
  protected readonly title = computed(
    () => `${this.id() ? 'Edit' : 'New'} ${this.isCustomer() ? 'customer' : 'vendor'}`,
  );

  protected readonly v = signal<PartyInput>(blankParty('customer'));
  protected readonly errors = signal<Record<string, string>>({});
  protected readonly loading = signal(false);
  protected readonly saving = signal(false);
  protected readonly loadError = signal<ProblemDetails | null>(null);
  protected readonly saveError = signal<ProblemDetails | null>(null);
  protected readonly version = signal(0);
  protected readonly custom = signal<Record<string, unknown> | null>(null);
  private before: PartyInput | null = null;
  protected readonly policies = [
    { value: 'warn' as const, label: 'Warn and allow' },
    { value: 'block' as const, label: 'Block the sale' },
    { value: 'hold' as const, label: 'Hold orders for release' },
  ];

  /** Employees and users who can be the salesperson (empty without access to either list). */
  protected readonly staff = signal<{ value: string; label: string }[]>([]);
  protected readonly groups = signal<{ value: string; label: string }[]>([]);
  protected readonly terms = signal<PaymentTerm[]>([]);
  protected readonly termOptions = computed(() => [{ value: '', label: 'No term' }, ...this.terms().map((t) => ({ value: t.id, label: t.name }))]);

  constructor() {
    this.api.paymentTerms().subscribe({ next: (t) => this.terms.set(t), error: () => this.terms.set([]) });
    this.api.customerGroups().subscribe({
      next: (g) => this.groups.set(g.length ? [{ value: '', label: 'No group' }, ...g.map((x) => ({ value: x.id, label: x.name }))] : []),
      error: () => this.groups.set([]),
    });
    inject(SalesDocsApi)
      .salespeople()
      .subscribe((s) => this.staff.set(s.length ? [{ value: '', label: 'No salesperson' }, ...s] : []));
    inject(ShortcutService).registerFor(inject(DestroyRef), [
      { combo: 'ctrl+s', description: 'Save', handler: () => this.save() },
    ]);
    queueMicrotask(() => this.load());
  }

  protected load(): void {
    this.loadError.set(null);
    if (!this.id()) {
      this.v.set(blankParty(this.kind()));
      return;
    }
    this.loading.set(true);
    this.api.get(this.id()).subscribe({
      next: (d) => {
        this.version.set(d.version);
        this.custom.set(d.custom ?? null);
        this.before = partyToInput(d);
        this.v.set(this.before);
        this.loading.set(false);
      },
      error: (e: unknown) => {
        this.loadError.set(toProblem(e));
        this.loading.set(false);
      },
    });
  }

  protected set<K extends keyof PartyInput>(key: K, value: PartyInput[K]): void {
    this.v.update((v) => ({ ...v, [key]: value }));
    if (this.errors()[key]) this.errors.update(({ [key]: _, ...rest }) => rest);
  }

  protected setTerm(id: string): void {
    this.set('payment_term_id', id);
    const term = this.terms().find((t) => t.id === id);
    if (term) this.set('credit_days', term.due_days);
  }

  protected setDays(text: string): void {
    this.set('credit_days', text === '' ? 0 : Number.parseInt(text, 10));
  }

  protected save(): void {
    if (this.saving() || this.loading()) return;
    const input = this.v();
    const errors = validateParty(input);
    this.errors.set(errors);
    this.saveError.set(null);
    if (Object.keys(errors).length) return;
    this.saving.set(true);
    const id = this.id();
    (id ? this.api.update(id, this.version(), input, this.before) : this.api.create(input)).subscribe({
      next: () => {
        this.toast.success(id ? 'Saved' : `${input.name} added`);
        void this.router.navigateByUrl(this.listLink());
      },
      error: (e: unknown) => {
        const p = toProblem(e);
        this.saveError.set(p);
        this.errors.set(fieldErrors(p));
        this.saving.set(false);
      },
    });
  }
}
