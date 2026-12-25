import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, input, signal } from '@angular/core';
import { CustomFieldsCardComponent } from '../../shared/data/custom-fields';
import { Router, RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ProblemDetails, fieldErrors, toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import {
  ButtonComponent,
  CardComponent,
  DecimalInputComponent,
  DialogComponent,
  ErrorStateComponent,
  FormActionsComponent,
  FormFieldComponent,
  FormSectionComponent,
  InputComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SelectComponent,
  SkeletonComponent,
} from '../../shared/ui';
import { SalesDocsApi } from '../sales/orders.api';
import { PartiesApi, PartyAddress, PartyContact, PartyInput, PaymentTerm, PartyKind, accountLink, blankParty, partyToInput, validateParty } from './parties.api';
import { PartyPeopleComponent } from './party-people.card';

/** A customer or vendor: who they are, their terms, and (once saved) contacts, addresses and extra fields. */
@Component({
  selector: 'erp-party-form-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    CustomFieldsCardComponent,
    PartyPeopleComponent,
    RouterLink,
    ButtonComponent,
    CardComponent,
    DecimalInputComponent,
    DialogComponent,
    ErrorStateComponent,
    FormActionsComponent,
    FormFieldComponent,
    FormSectionComponent,
    InputComponent,
    PageHeaderComponent,
    ProblemNoteComponent,
    SelectComponent,
    SkeletonComponent,
  ],
  template: `
    <erp-page-header [title]="title()" [back]="backLink()" [backLabel]="id() ? v().name || 'Account' : isCustomer() ? 'Customers' : 'Vendors'" />

    @if (loadError(); as err) {
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (loading()) {
      <erp-card><erp-skeleton [lines]="6" height="36px" /></erp-card>
    } @else {
      <form (submit)="$event.preventDefault(); save()" novalidate>
        <erp-problem-note [problem]="saveError()" />
        <erp-card [flush]="true">
          <erp-form-section [title]="isCustomer() ? 'Customer' : 'Vendor'" help="Only the name is needed. Phone and email are used to share invoices and statements.">
            <erp-form-field class="full" label="Name" [required]="true" [error]="errors()['name']">
              <erp-input [value]="v().name" (valueChange)="set('name', $event)" [invalid]="!!errors()['name']" ariaLabel="Name" />
            </erp-form-field>
            <erp-form-field label="Phone" [error]="errors()['phone']">
              <erp-input type="tel" [value]="v().phone" (valueChange)="set('phone', $event)" ariaLabel="Phone" />
            </erp-form-field>
            <erp-form-field label="WhatsApp" hint="Leave empty if it is the same number.">
              <erp-input type="tel" [value]="v().whatsapp" (valueChange)="set('whatsapp', $event)" ariaLabel="WhatsApp" />
            </erp-form-field>
            <erp-form-field label="Email" [error]="errors()['email']">
              <erp-input type="email" [value]="v().email" (valueChange)="set('email', $event)" [invalid]="!!errors()['email']" ariaLabel="Email" />
            </erp-form-field>
            <erp-form-field label="Tax number" hint="Printed on tax invoices.">
              <erp-input [value]="v().tax_no" (valueChange)="set('tax_no', $event)" ariaLabel="Tax number" />
            </erp-form-field>
            <erp-form-field label="They are a">
              <erp-select [options]="kinds" [value]="v().kind" (valueChange)="set('kind', $event ?? 'organisation')" ariaLabel="Person or business" />
            </erp-form-field>
            @if (!id()) {
              <erp-form-field label="Contact person" hint="Who you call about orders and payments.">
                <erp-input [value]="v().contact" (valueChange)="set('contact', $event)" ariaLabel="Contact person" />
              </erp-form-field>
              <erp-form-field class="full" label="Address">
                <erp-input [value]="v().address" (valueChange)="set('address', $event)" ariaLabel="Address" />
              </erp-form-field>
              <erp-form-field label="City">
                <erp-input [value]="v().city" (valueChange)="set('city', $event)" ariaLabel="City" />
              </erp-form-field>
            }
          </erp-form-section>

          @if (v().is_customer) {
            <erp-form-section title="Selling terms" help="How much they may owe, how long they have to pay, and whose prices they get.">
              @if (canLimit()) {
                <erp-form-field label="Credit limit" hint="The most this customer may owe. 0 means no limit." [error]="errors()['credit_limit']">
                  <erp-decimal-input [value]="v().credit_limit" (valueChange)="set('credit_limit', $event || '0')" [precision]="2" ariaLabel="Credit limit" />
                </erp-form-field>
                <erp-form-field label="Over the limit" hint="Warn the seller, or stop the sale until a manager allows it.">
                  <erp-select [options]="policies()" [value]="v().credit_policy" (valueChange)="set('credit_policy', $event ?? 'warn')" ariaLabel="Credit policy" />
                </erp-form-field>
              }
              @if (terms().length) {
                <erp-form-field label="Payment term" hint="Choosing a term sets the days to pay.">
                  <erp-select [options]="termOptions()" [value]="v().payment_term_id" (valueChange)="setTerm($event ?? '')" ariaLabel="Payment term" />
                </erp-form-field>
              }
              <erp-form-field label="Days to pay" hint="An invoice is due this many days after its date." [error]="errors()['credit_days']">
                <erp-decimal-input [value]="'' + v().credit_days" (valueChange)="setDays('credit_days', $event)" [precision]="0" suffix="days" [invalid]="!!errors()['credit_days']" ariaLabel="Credit days" />
              </erp-form-field>
              @if (groups().length) {
                <erp-form-field label="Customer group" hint="Trade schemes and prices of the group apply.">
                  <erp-select [options]="groups()" [value]="v().customer_group_id ?? ''" (valueChange)="set('customer_group_id', $event ?? '')" ariaLabel="Customer group" />
                </erp-form-field>
              }
              @if (priceLists().length) {
                <erp-form-field label="Price list" hint="Used before the group's list and the item price.">
                  <erp-select [options]="priceLists()" [value]="v().price_list_id ?? ''" (valueChange)="set('price_list_id', $event ?? '')" ariaLabel="Price list" />
                </erp-form-field>
              }
              @if (staff().length) {
                <erp-form-field label="Salesperson" hint="Earns the commission on this customer's sales.">
                  <erp-select [options]="staff()" [value]="v().salesperson_id" (valueChange)="set('salesperson_id', $event ?? '')" ariaLabel="Salesperson" />
                </erp-form-field>
              }
            </erp-form-section>
          }

          @if (v().is_vendor) {
            <erp-form-section title="Buying terms" help="When their bills are due, and how long goods take to arrive.">
              @if (terms().length) {
                <erp-form-field label="Payment term" hint="Choosing a term sets the days to pay.">
                  <erp-select [options]="termOptions()" [value]="v().vendor_term_id" (valueChange)="setTerm($event ?? '', true)" ariaLabel="Vendor payment term" />
                </erp-form-field>
              }
              <erp-form-field label="Days to pay" hint="A bill is due this many days after its date." [error]="errors()['vendor_days']">
                <erp-decimal-input [value]="'' + v().vendor_days" (valueChange)="setDays('vendor_days', $event)" [precision]="0" suffix="days" ariaLabel="Days to pay the vendor" />
              </erp-form-field>
              <erp-form-field label="Lead time" hint="Days from the order to the goods." [error]="errors()['lead_time_days']">
                <erp-decimal-input [value]="'' + v().lead_time_days" (valueChange)="setDays('lead_time_days', $event)" [precision]="0" suffix="days" ariaLabel="Lead time" />
              </erp-form-field>
            </erp-form-section>
          }

          <erp-form-section title="Used for" help="Someone you sell to and buy from is one record with both sides.">
            <div class="full both">
              <label><input type="checkbox" [checked]="v().is_customer" (change)="set('is_customer', $any($event.target).checked)" /> Customer: buys from us</label>
              <label><input type="checkbox" [checked]="v().is_vendor" (change)="set('is_vendor', $any($event.target).checked)" /> Vendor: sells to us</label>
              @if (errors()['role']; as e) {
                <p class="err" role="alert">{{ e }}</p>
              }
            </div>
          </erp-form-section>
        </erp-card>
        <erp-form-actions>
          @if (saveError(); as p) {
            <span form-info class="err" role="alert">{{ p.detail || p.title }}</span>
          }
          <a erp-button [routerLink]="backLink()">Cancel</a>
          <button erp-button variant="primary" type="submit" [loading]="saving()">{{ id() ? 'Save changes' : isCustomer() ? 'Add customer' : 'Add vendor' }} <kbd>Ctrl S</kbd></button>
        </erp-form-actions>
      </form>

      @if (id() && version()) {
        <div class="doc-stack more">
          <erp-custom-fields entity="party" [path]="'/core/parties/' + id()" [version]="version()" [custom]="custom()" (saved)="version.set($event.version)" />
          <erp-party-people [partyId]="id()" [canEdit]="canEdit()" [(contacts)]="contacts" [(addresses)]="addresses" />
          @if (canArchive()) {
            <erp-card>
              <div class="danger">
                <div>
                  <strong>Archive this {{ isCustomer() ? 'customer' : 'vendor' }}</strong>
                  <p class="muted">Hidden from lists and pickers, and can be restored. Only possible while there are no invoices, bills or payments.</p>
                </div>
                <button erp-button type="button" (click)="archiveOpen.set(true)">Archive</button>
              </div>
            </erp-card>
          }
        </div>
        <erp-dialog title="Archive" width="420px" [(visible)]="archiveOpen">
          <p class="ask">Archive <strong>{{ v().name }}</strong>? You can restore it from the Archived list.</p>
          <div dialog-footer class="foot">
            <button erp-button type="button" (click)="archiveOpen.set(false)">Keep</button>
            <button erp-button variant="danger" type="button" [loading]="archiving()" (click)="archive()">Archive</button>
          </div>
        </erp-dialog>
      }
    }
  `,
  styles: `
    .both {
      display: grid;
      gap: var(--sp-3);
    }
    .both label {
      display: inline-flex;
      gap: var(--sp-2);
      align-items: center;
    }
    .err {
      margin: 0;
      color: var(--danger);
      font-size: 12.5px;
    }
    .more {
      margin-top: var(--sp-6);
    }
    .danger {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: var(--sp-3);
    }
    .danger p,
    .ask {
      margin: 0;
    }
    .foot {
      display: flex;
      justify-content: flex-end;
      gap: var(--sp-2);
    }
  `,
})
export class PartyFormPage {
  private readonly api = inject(PartiesApi);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);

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
  protected readonly contacts = signal<PartyContact[]>([]);
  protected readonly addresses = signal<PartyAddress[]>([]);
  protected readonly archiveOpen = signal(false);
  protected readonly archiving = signal(false);
  protected readonly canEdit = computed(() => this.auth.can('core.party.edit'));
  protected readonly canArchive = computed(() => this.auth.can('core.party.delete'));
  /** Denied when the credit module is off: the limit is then left as it is. */
  protected readonly canLimit = computed(() => this.auth.can('core.customer.set_credit_limit'));
  protected readonly backLink = computed(() => (this.id() ? this.account().join('/') : this.listLink()));
  private readonly account = computed(() => {
    const to = accountLink(this.kind(), this.id(), (p) => this.auth.can(p));
    return to.join('/') === `/parties/${this.kind()}s/${this.id()}` ? [this.listLink()] : to;
  });
  protected readonly kinds = [
    { value: 'organisation' as const, label: 'Business' },
    { value: 'person' as const, label: 'Person' },
  ];
  /** Orders can only wait for a release where there are sales orders. */
  protected readonly policies = computed(() => [
    { value: 'warn' as const, label: 'Warn and allow' },
    { value: 'block' as const, label: 'Block the sale' },
    ...(this.auth.can('sales.order.view') || this.v().credit_policy === 'hold' ? [{ value: 'hold' as const, label: 'Hold orders for release' }] : []),
  ]);
  protected readonly priceLists = signal<{ value: string; label: string }[]>([]);

  /** Employees and users who can be the salesperson (empty without access to either list). */
  protected readonly staff = signal<{ value: string; label: string }[]>([]);
  protected readonly groups = signal<{ value: string; label: string }[]>([]);
  protected readonly terms = signal<PaymentTerm[]>([]);
  protected readonly termOptions = computed(() => [{ value: '', label: 'No term' }, ...this.terms().map((t) => ({ value: t.id, label: t.name }))]);

  constructor() {
    this.api.paymentTerms().subscribe({ next: (t) => this.terms.set(t), error: () => this.terms.set([]) });
    if (this.auth.can('inventory.price_list.view')) {
      this.api.priceLists().subscribe({
        next: (l) => this.priceLists.set(l.length ? [{ value: '', label: 'Item prices' }, ...l.map((x) => ({ value: x.id, label: x.name }))] : []),
        error: () => this.priceLists.set([]),
      });
    }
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
        this.v.set(partyToInput(d));
        this.contacts.set(d.contacts ?? []);
        this.addresses.set(d.addresses ?? []);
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

  protected setTerm(id: string, vendor = false): void {
    this.set(vendor ? 'vendor_term_id' : 'payment_term_id', id);
    const term = this.terms().find((t) => t.id === id);
    if (term) this.set(vendor ? 'vendor_days' : 'credit_days', term.due_days);
  }

  protected setDays(key: 'credit_days' | 'vendor_days' | 'lead_time_days', text: string): void {
    this.set(key, text === '' ? 0 : Number.parseInt(text, 10));
  }

  protected archive(): void {
    if (this.archiving()) return;
    this.archiving.set(true);
    this.api.archive(this.id(), this.version()).subscribe({
      next: () => {
        this.toast.success(`${this.v().name} archived`);
        void this.router.navigateByUrl(this.listLink());
      },
      error: (e: unknown) => {
        this.archiving.set(false);
        this.archiveOpen.set(false);
        this.saveError.set(toProblem(e));
      },
    });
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
    (id ? this.api.update(id, this.version(), input) : this.api.create(input)).subscribe({
      next: (p) => {
        this.toast.success(id ? 'Saved' : `${input.name} added`);
        void this.router.navigate(accountLink(this.kind(), p.id, (x) => this.auth.can(x)));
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
