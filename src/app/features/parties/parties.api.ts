import { Injectable, inject } from '@angular/core';
import { Observable, switchMap, of, map } from 'rxjs';
import { ApiClient, Page } from '../../core/http/api-client';
import { clean } from '../../shared/util/body';
import { toMoneyString } from '../../shared/util/decimal';

/**
 * Parties API (backend/internal/modules/parties/http.go): GET/POST /core/parties, GET/PATCH
 * /core/parties/{id}, POST /core/parties/{id}/addresses. The customer and vendor sides are nested
 * profiles; the form below works on a flat shape and maps to and from the wire shape.
 */

export type PartyKind = 'customer' | 'vendor';

export interface PartyAddress {
  id?: string;
  label: string;
  line1: string;
  line2?: string | null;
  city?: string | null;
  region?: string | null;
  country?: string | null;
  postal_code?: string | null;
  is_default: boolean;
}

/** Party as GET /core/parties and GET /core/parties/{id} return it. */
export interface Party {
  /** The company's own fields (Settings → Extra Fields). */
  custom?: Record<string, unknown> | null;
  id: string;
  code: string;
  name: string;
  kind: string;
  is_customer: boolean;
  is_vendor: boolean;
  phone: string | null;
  whatsapp?: string | null;
  email: string | null;
  tax_id: string | null;
  version: number;
  customer?: {
    credit_limit: string;
    credit_days: number;
    credit_policy: string;
    payment_term_id?: string | null;
    salesperson_id?: string | null;
    customer_group_id?: string | null;
    price_list_id?: string | null;
  } | null;
  vendor?: { credit_days: number; lead_time_days: number; payment_term_id?: string | null } | null;
  addresses?: PartyAddress[] | null;
}

export type PartyRow = Party;

/** core.payment_terms row: a named credit period. */
export interface PaymentTerm {
  id: string;
  code: string;
  name: string;
  due_days: number;
}

/** core.customer_groups row: schemes (trade promotions) and a price list can be limited to a group. */
export interface CustomerGroup {
  id: string;
  code: string;
  name: string;
  price_list_id: string | null;
}

/** The party form. */
export interface PartyInput {
  name: string;
  phone: string;
  email: string;
  address: string;
  city: string;
  tax_no: string;
  is_customer: boolean;
  is_vendor: boolean;
  /** Money string; "0" means no limit. */
  credit_limit: string;
  credit_days: number;
  /** Sell past the limit with a warning, or block the sale. */
  credit_policy: 'warn' | 'block' | 'hold';
  /** HR employee whose commission this customer's sales earn; '' = none. */
  salesperson_id: string;
  /** Kept as it was: the form does not edit it. */
  payment_term_id: string;
  /** Trade schemes and group prices follow the group (X2); '' = none. */
  customer_group_id?: string;
  /** Kept as it was: the form does not edit it (the server would clear it otherwise). */
  price_list_id?: string;
}

/** Wire party → form values. */
export function partyToInput(p: Party): PartyInput {
  const addr = (p.addresses ?? []).find((a) => a.is_default) ?? p.addresses?.[0];
  return {
    name: p.name,
    phone: p.phone ?? '',
    email: p.email ?? '',
    address: addr?.line1 ?? '',
    city: addr?.city ?? '',
    tax_no: p.tax_id ?? '',
    is_customer: p.is_customer,
    is_vendor: p.is_vendor,
    credit_limit: p.customer?.credit_limit ?? '0',
    credit_days: p.customer?.credit_days ?? p.vendor?.credit_days ?? 0,
    credit_policy: p.customer?.credit_policy === 'block' || p.customer?.credit_policy === 'hold' ? p.customer.credit_policy : 'warn',
    salesperson_id: p.customer?.salesperson_id ?? '',
    payment_term_id: p.customer?.payment_term_id ?? '',
    customer_group_id: p.customer?.customer_group_id ?? '',
    price_list_id: p.customer?.price_list_id ?? '',
  };
}

function profiles(v: PartyInput): Pick<Party, 'customer' | 'vendor'> {
  return {
    customer: v.is_customer
      ? {
          credit_limit: toMoneyString(v.credit_limit || '0'),
          credit_days: v.credit_days,
          credit_policy: v.credit_policy,
          salesperson_id: v.salesperson_id || null,
          payment_term_id: v.payment_term_id || null,
          customer_group_id: v.customer_group_id || null,
          price_list_id: v.price_list_id || null,
        }
      : undefined,
    vendor: v.is_vendor ? { credit_days: v.credit_days, lead_time_days: 0 } : undefined,
  };
}

function address(v: PartyInput): PartyAddress | undefined {
  return v.address.trim() ? { label: 'Main', line1: v.address.trim(), city: v.city.trim() || undefined, is_default: true } : undefined;
}

/** POST /core/parties body (parties.Input). */
export function createBody(v: PartyInput): object {
  const a = address(v);
  return clean({
    name: v.name.trim(),
    kind: 'organisation',
    is_customer: v.is_customer,
    is_vendor: v.is_vendor,
    phone: v.phone.trim(),
    email: v.email.trim(),
    tax_id: v.tax_no.trim(),
    ...profiles(v),
    addresses: a ? [a] : undefined,
  });
}

/** PATCH /core/parties/{id} body (parties.Patch). Empty text clears the field. */
export function patchBody(version: number, v: PartyInput): object {
  return {
    version,
    name: v.name.trim(),
    is_customer: v.is_customer,
    is_vendor: v.is_vendor,
    phone: v.phone.trim(),
    email: v.email.trim(),
    tax_id: v.tax_no.trim(),
    ...clean(profiles(v)),
  };
}

@Injectable({ providedIn: 'root' })
export class PartiesApi {
  private readonly api = inject(ApiClient);

  list(kind: PartyKind, q: string, cursor: string | null): Observable<Page<PartyRow>> {
    const filter = kind === 'customer' ? { is_customer: true } : { is_vendor: true };
    return this.api.list<PartyRow>('/core/parties', { ...filter, q, cursor, limit: 50 }, { silent: true });
  }

  get(id: string): Observable<Party> {
    return this.api.get<Party>(`/core/parties/${id}`, undefined, { silent: true });
  }

  /** Payment terms (GET /core/payment-terms). */
  paymentTerms(): Observable<PaymentTerm[]> {
    return this.api.get<{ items: PaymentTerm[] | null }>('/core/payment-terms', undefined, { silent: true }).pipe(map((r) => r.items ?? []));
  }

  /** Creates a term, or changes the one with the same code. */
  savePaymentTerm(t: { code: string; name: string; due_days: number }): Observable<PaymentTerm> {
    return this.api.put<PaymentTerm>('/core/payment-terms', t, { silent: true });
  }

  /** Customer groups (GET /core/customer-groups). */
  customerGroups(): Observable<CustomerGroup[]> {
    return this.api.get<{ items: CustomerGroup[] }>('/core/customer-groups', undefined, { silent: true }).pipe(map((r) => r.items ?? []));
  }

  /** Creates a group, or renames the one with the same code. */
  saveCustomerGroup(g: { code: string; name: string; price_list_id?: string | null }): Observable<CustomerGroup> {
    return this.api.put<CustomerGroup>('/core/customer-groups', g, { silent: true });
  }

  /** Refused while customers are in the group. */
  deleteCustomerGroup(id: string): Observable<unknown> {
    return this.api.delete(`/core/customer-groups/${id}`, { silent: true });
  }

  create(input: PartyInput): Observable<Party> {
    return this.api.post<Party>('/core/parties', createBody(input), { silent: true });
  }

  /** Saves the party; a new or changed address is added as the default address. */
  update(id: string, version: number, input: PartyInput, before: PartyInput | null): Observable<Party> {
    const a = address(input);
    const addressChanged = !!a && (!before || before.address !== input.address || before.city !== input.city);
    return this.api
      .patch<Party>(`/core/parties/${id}`, patchBody(version, input), { silent: true })
      .pipe(switchMap((p) => (addressChanged ? this.api.post(`/core/parties/${id}/addresses`, clean(a), { silent: true }).pipe(map(() => p)) : of(p))));
  }
}

export function blankParty(kind: PartyKind): PartyInput {
  return {
    name: '',
    phone: '',
    email: '',
    address: '',
    city: '',
    tax_no: '',
    is_customer: kind === 'customer',
    is_vendor: kind === 'vendor',
    credit_limit: '0',
    credit_days: 0,
    credit_policy: 'warn',
    salesperson_id: '',
    payment_term_id: '',
  };
}

/** Client-side checks; the server validates again. */
export function validateParty(p: PartyInput): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!p.name.trim()) errors['name'] = 'Name is required.';
  if (p.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(p.email)) errors['email'] = 'Enter a valid email address.';
  if (!Number.isInteger(p.credit_days) || p.credit_days < 0 || p.credit_days > 365) {
    errors['credit_days'] = 'Credit days must be between 0 and 365.';
  }
  return errors;
}
