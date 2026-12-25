import { ChangeDetectionStrategy, Component, inject, input, model, signal } from '@angular/core';
import { Observable } from 'rxjs';
import { ToastService } from '../../core/notify/toast.service';
import { BadgeComponent, ButtonComponent, CardComponent, DialogComponent, FormFieldComponent, InputComponent, ProblemNoteComponent } from '../../shared/ui';
import { submitState } from '../../shared/util/submit';
import { PartiesApi, PartyAddress, PartyContact } from './parties.api';

const blankAddress = (): PartyAddress => ({ label: '', line1: '', line2: '', city: '', region: '', postal_code: '', country: '', is_default: false });
const blankContact = (): PartyContact => ({ name: '', role: '', phone: '', email: '' });

/** One line of an address: "Shop 4, Main Road, Lahore, 54000". */
export function addressLine(a: PartyAddress): string {
  return [a.line1, a.line2, a.city, a.region, a.postal_code, a.country].map((x) => (x ?? '').trim()).filter(Boolean).join(', ');
}

/** The server makes the oldest address the default when the default one goes. */
function withDefault(l: PartyAddress[]): PartyAddress[] {
  return l.some((a) => a.is_default) ? l : l.map((a, i) => ({ ...a, is_default: i === 0 }));
}

/** Contact persons and addresses of a customer or vendor. Each is added in a side panel and saved at once. */
@Component({
  selector: 'erp-party-people',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BadgeComponent, ButtonComponent, CardComponent, DialogComponent, FormFieldComponent, InputComponent, ProblemNoteComponent],
  template: `
    <div class="two">
      <erp-card title="Contact persons" [flush]="true">
        @if (canEdit()) {
          <button card-actions erp-button size="sm" type="button" (click)="startContact()">Add contact</button>
        }
        <ul class="rows">
          @for (c of contacts(); track c.id) {
            <li>
              <div class="grow">
                <strong>{{ c.name }}</strong>@if (c.role) {<span class="muted"> · {{ c.role }}</span>}
                @if (c.phone || c.email) {
                  <div class="muted small"><bdi dir="ltr">{{ c.phone }}</bdi>{{ c.phone && c.email ? ' · ' : '' }}{{ c.email }}</div>
                }
              </div>
              @if (canEdit()) {
                <button erp-button size="sm" variant="ghost" type="button" [attr.aria-label]="'Remove ' + c.name" (click)="asking.set({ what: 'contact', id: c.id!, name: c.name })">Remove</button>
              }
            </li>
          } @empty {
            <li class="muted">Nobody yet. Add the person you call about orders or payments.</li>
          }
        </ul>
      </erp-card>

      <erp-card title="Addresses" [flush]="true">
        @if (canEdit()) {
          <button card-actions erp-button size="sm" type="button" (click)="startAddress()">Add address</button>
        }
        <ul class="rows">
          @for (a of addresses(); track a.id) {
            <li>
              <div class="grow">
                <strong>{{ a.label }}</strong>
                @if (a.is_default) {<erp-badge tone="brand">Default</erp-badge>}
                <div class="muted small">{{ line(a) }}</div>
              </div>
              @if (canEdit()) {
                <button erp-button size="sm" variant="ghost" type="button" [attr.aria-label]="'Remove address ' + a.label" (click)="asking.set({ what: 'address', id: a.id!, name: a.label })">Remove</button>
              }
            </li>
          } @empty {
            <li class="muted">No address yet. The default one is printed on invoices and orders.</li>
          }
        </ul>
      </erp-card>
    </div>

    <erp-dialog title="Add contact person" [side]="true" width="420px" [(visible)]="contactOpen">
      <form class="doc-stack" id="party-contact" (submit)="$event.preventDefault(); saveContact()" novalidate>
        <erp-problem-note [problem]="state.problem()" />
        <erp-form-field label="Name" [required]="true" [error]="state.errors()['name']">
          <erp-input [value]="contact().name" (valueChange)="setContact('name', $event)" ariaLabel="Contact name" />
        </erp-form-field>
        <erp-form-field label="Role" hint="For example Owner, Accounts or Buyer.">
          <erp-input [value]="contact().role ?? ''" (valueChange)="setContact('role', $event)" ariaLabel="Contact role" />
        </erp-form-field>
        <erp-form-field label="Phone">
          <erp-input type="tel" [value]="contact().phone ?? ''" (valueChange)="setContact('phone', $event)" ariaLabel="Contact phone" />
        </erp-form-field>
        <erp-form-field label="Email" [error]="state.errors()['email']">
          <erp-input type="email" [value]="contact().email ?? ''" (valueChange)="setContact('email', $event)" ariaLabel="Contact email" />
        </erp-form-field>
      </form>
      <div dialog-footer class="foot">
        <button erp-button type="button" (click)="contactOpen.set(false)">Cancel</button>
        <button erp-button variant="primary" type="submit" form="party-contact" [loading]="state.saving()">Add contact</button>
      </div>
    </erp-dialog>

    <erp-dialog title="Add address" [side]="true" width="420px" [(visible)]="addressOpen">
      <form class="doc-stack" id="party-address" (submit)="$event.preventDefault(); saveAddress()" novalidate>
        <erp-problem-note [problem]="state.problem()" />
        <erp-form-field label="Name of this address" hint="For example Head office or Warehouse.">
          <erp-input [value]="address().label" (valueChange)="setAddress('label', $event)" placeholder="Main" ariaLabel="Address name" />
        </erp-form-field>
        <erp-form-field label="Address" [required]="true" [error]="state.errors()['line1']">
          <erp-input [value]="address().line1" (valueChange)="setAddress('line1', $event)" ariaLabel="Address line 1" />
        </erp-form-field>
        <erp-form-field label="Area or second line">
          <erp-input [value]="address().line2 ?? ''" (valueChange)="setAddress('line2', $event)" ariaLabel="Address line 2" />
        </erp-form-field>
        <div class="pair">
          <erp-form-field label="City">
            <erp-input [value]="address().city ?? ''" (valueChange)="setAddress('city', $event)" ariaLabel="Address city" />
          </erp-form-field>
          <erp-form-field label="Province or state">
            <erp-input [value]="address().region ?? ''" (valueChange)="setAddress('region', $event)" ariaLabel="Address region" />
          </erp-form-field>
          <erp-form-field label="Postal code">
            <erp-input [value]="address().postal_code ?? ''" (valueChange)="setAddress('postal_code', $event)" ariaLabel="Postal code" />
          </erp-form-field>
          <erp-form-field label="Country" hint="Two letters, like PK." [error]="state.errors()['country']">
            <erp-input [value]="address().country ?? ''" (valueChange)="setAddress('country', $event)" ariaLabel="Country" />
          </erp-form-field>
        </div>
        <label class="check"><input type="checkbox" [checked]="address().is_default" (change)="setAddress('is_default', $any($event.target).checked)" /> Use as the default address</label>
      </form>
      <div dialog-footer class="foot">
        <button erp-button type="button" (click)="addressOpen.set(false)">Cancel</button>
        <button erp-button variant="primary" type="submit" form="party-address" [loading]="state.saving()">Add address</button>
      </div>
    </erp-dialog>

    <erp-dialog [title]="asking()?.what === 'contact' ? 'Remove contact' : 'Remove address'" width="420px" [visible]="!!asking()" (visibleChange)="$event || asking.set(null)">
      <p class="ask">Remove <strong>{{ asking()?.name }}</strong>? Documents already saved keep what they had.</p>
      <div dialog-footer class="foot">
        <button erp-button type="button" (click)="asking.set(null)">Keep</button>
        <button erp-button variant="danger" type="button" [loading]="state.saving()" (click)="remove()">Remove</button>
      </div>
    </erp-dialog>
  `,
  styles: `
    .two {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(min(100%, 340px), 1fr));
      gap: var(--sp-4);
      align-items: start;
    }
    .grow {
      flex: 1;
      min-width: 0;
      overflow-wrap: anywhere;
    }
    .small {
      font-size: 12.5px;
    }
    .pair {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 14px;
    }
    .check {
      display: flex;
      align-items: center;
      gap: var(--sp-2);
    }
    .foot {
      display: flex;
      justify-content: flex-end;
      gap: var(--sp-2);
    }
    .ask {
      margin: 0;
    }
  `,
})
export class PartyPeopleComponent {
  private readonly api = inject(PartiesApi);
  private readonly toast = inject(ToastService);

  readonly partyId = input.required<string>();
  readonly canEdit = input(false);
  readonly contacts = model<PartyContact[]>([]);
  readonly addresses = model<PartyAddress[]>([]);

  protected readonly contactOpen = signal(false);
  protected readonly addressOpen = signal(false);
  protected readonly contact = signal<PartyContact>(blankContact());
  protected readonly address = signal<PartyAddress>(blankAddress());
  protected readonly asking = signal<{ what: 'contact' | 'address'; id: string; name: string } | null>(null);
  protected readonly state = submitState();
  protected readonly line = addressLine;

  protected startContact(): void {
    this.state.reset();
    this.contact.set(blankContact());
    this.contactOpen.set(true);
  }

  protected startAddress(): void {
    this.state.reset();
    this.address.set({ ...blankAddress(), is_default: !this.addresses().length });
    this.addressOpen.set(true);
  }

  protected setContact(key: keyof PartyContact, value: string): void {
    this.contact.update((c) => ({ ...c, [key]: value }));
  }

  protected setAddress<K extends keyof PartyAddress>(key: K, value: PartyAddress[K]): void {
    this.address.update((a) => ({ ...a, [key]: value }));
  }

  protected saveContact(): void {
    const c = this.contact();
    const errors: Record<string, string> = {};
    if (!c.name.trim()) errors['name'] = 'Enter the name.';
    if (c.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(c.email.trim())) errors['email'] = 'Enter a valid email address.';
    if (!this.state.check(errors)) return;
    this.state.run(
      () => this.api.addContact(this.partyId(), c),
      (saved) => {
        this.contacts.update((l) => [...l, saved]);
        this.contactOpen.set(false);
        this.toast.success(`${saved.name} added`);
      },
    );
  }

  protected saveAddress(): void {
    const a = this.address();
    const errors: Record<string, string> = {};
    if (!a.line1.trim()) errors['line1'] = 'Enter the address.';
    if (a.country?.trim() && a.country.trim().length !== 2) errors['country'] = 'Use two letters.';
    if (!this.state.check(errors)) return;
    this.state.run(
      () => this.api.addAddress(this.partyId(), a),
      (saved) => {
        this.addresses.update((l) => [...l.map((x) => (saved.is_default ? { ...x, is_default: false } : x)), saved]);
        this.addressOpen.set(false);
        this.toast.success('Address added');
      },
    );
  }

  protected remove(): void {
    const ask = this.asking();
    if (!ask) return;
    const call: Observable<unknown> = ask.what === 'contact' ? this.api.removeContact(this.partyId(), ask.id) : this.api.removeAddress(this.partyId(), ask.id);
    this.state.run(
      () => call,
      () => {
        if (ask.what === 'contact') this.contacts.update((l) => l.filter((x) => x.id !== ask.id));
        else this.addresses.update((l) => withDefault(l.filter((x) => x.id !== ask.id)));
        this.asking.set(null);
        this.toast.success('Removed');
      },
      (p) => {
        this.toast.error('Could not remove', p.detail || p.title);
        this.asking.set(null);
        return true;
      },
    );
  }
}
