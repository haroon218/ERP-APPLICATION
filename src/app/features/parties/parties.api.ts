import { Injectable, inject } from '@angular/core';
import { EMPTY, Observable, expand, map, reduce } from 'rxjs';
import { ApiClient, Page } from '../../core/http/api-client';
import { clean } from '../../shared/util/body';
import { dec, sum, toFixed, toMoneyString } from '../../shared/util/decimal';

/**
 * Parties API (backend/internal/modules/parties/http.go): GET/POST /core/parties, GET/PATCH
 * /core/parties/{id}, POST /core/parties/{id}/addresses. The customer and vendor sides are nested
 * profiles; the form below works on a flat shape and maps to and from the wire shape.
 */

export type PartyKind = 'customer' | 'vendor';

export interface PartyContact {
  id?: string;
  name: string;
  role?: string | null;
  phone?: string | null;
  email?: string | null;
}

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
  contacts?: PartyContact[] | null;
  /** Set while the party is archived. */
  deleted_at?: string | null;
}

export type PartyRow = Party;

/** Which half of a party's ledger: what they owe us, what we owe them, or cash lent. */
export type LedgerSide = 'ar' | 'ap' | 'loan';

/** Row of GET /acct/parties/{id}/ledger, oldest first. */
export interface LedgerRow {
  id: string;
  date: string;
  due_date?: string | null;
  side: string;
  doc_type: string;
  source_id: string;
  doc_no: string;
  description: string;
  debit: string;
  credit: string;
  balance: string;
}

export interface LedgerPage {
  items: LedgerRow[] | null;
  next_cursor?: string;
  /** Balance before the first row of this page. */
  opening_balance: string;
}

/** Row of GET /acct/parties/{id}/open-items, oldest due first. Negative = an advance or credit note. */
export interface PartyOpenItem {
  id: string;
  side: string;
  source_type: string;
  source_id: string;
  doc_no: string;
  doc_date: string;
  due_date: string;
  amount: string;
  open_amount: string;
  days_overdue: number;
}

/** What one party owes (or is owed), from the aging report. */
export interface PartyBalance {
  /** Net of advances and credit notes. */
  total: string;
  overdue: string;
  /** Advances and credit notes not used yet (positive). */
  credits: string;
}

export interface PartyBalances {
  totals: PartyBalance;
  byParty: Map<string, PartyBalance>;
}

interface AgingRow {
  party_id: string;
  total: string;
  credits: string;
  d1_30: string;
  d31_60: string;
  d61_90: string;
  d90_plus: string;
}

interface AgingPage {
  items: AgingRow[] | null;
  totals: AgingRow;
  next_cursor?: string;
}

function agingBalance(r: AgingRow): PartyBalance {
  return { total: r.total, overdue: toFixed(sum([r.d1_30, r.d31_60, r.d61_90, r.d90_plus]), 2), credits: toFixed(dec(r.credits).abs(), 2) };
}

/** POST /sales/write-offs. Without open_item_ids the oldest bills go first. */
export interface WriteOffRequest {
  customer_id: string;
  date: string;
  amount: string;
  open_item_ids?: string[];
  reason: string;
}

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
  /** A person or a business. */
  kind: 'person' | 'organisation';
  phone: string;
  whatsapp: string;
  email: string;
  /** First address and contact of a new party; an existing one keeps its lists on their own cards. */
  address: string;
  contact: string;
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
  payment_term_id: string;
  /** Trade schemes and group prices follow the group (X2); '' = none. */
  customer_group_id?: string;
  /** Prices of this list instead of the item's own; '' = none. */
  price_list_id?: string;
  /** The vendor's own terms: days we have to pay, days until goods arrive. */
  vendor_days: number;
  vendor_term_id: string;
  lead_time_days: number;
}

/** Wire party → form values. */
export function partyToInput(p: Party): PartyInput {
  const addr = (p.addresses ?? []).find((a) => a.is_default) ?? p.addresses?.[0];
  return {
    name: p.name,
    kind: p.kind === 'person' ? 'person' : 'organisation',
    phone: p.phone ?? '',
    whatsapp: p.whatsapp ?? '',
    contact: p.contacts?.[0]?.name ?? '',
    email: p.email ?? '',
    address: addr?.line1 ?? '',
    city: addr?.city ?? '',
    tax_no: p.tax_id ?? '',
    is_customer: p.is_customer,
    is_vendor: p.is_vendor,
    credit_limit: p.customer?.credit_limit ?? '0',
    credit_days: p.customer?.credit_days ?? 0,
    credit_policy: p.customer?.credit_policy === 'block' || p.customer?.credit_policy === 'hold' ? p.customer.credit_policy : 'warn',
    salesperson_id: p.customer?.salesperson_id ?? '',
    payment_term_id: p.customer?.payment_term_id ?? '',
    customer_group_id: p.customer?.customer_group_id ?? '',
    price_list_id: p.customer?.price_list_id ?? '',
    vendor_days: p.vendor?.credit_days ?? 0,
    vendor_term_id: p.vendor?.payment_term_id ?? '',
    lead_time_days: p.vendor?.lead_time_days ?? 0,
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
    vendor: v.is_vendor ? { credit_days: v.vendor_days, lead_time_days: v.lead_time_days, payment_term_id: v.vendor_term_id || null } : undefined,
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
    kind: v.kind,
    is_customer: v.is_customer,
    is_vendor: v.is_vendor,
    phone: v.phone.trim(),
    whatsapp: v.whatsapp.trim(),
    email: v.email.trim(),
    tax_id: v.tax_no.trim(),
    ...profiles(v),
    addresses: a ? [a] : undefined,
    contacts: v.contact.trim() ? [{ name: v.contact.trim() }] : undefined,
  });
}

/** PATCH /core/parties/{id} body (parties.Patch). Empty text clears the field. */
export function patchBody(version: number, v: PartyInput): object {
  return {
    version,
    name: v.name.trim(),
    kind: v.kind,
    is_customer: v.is_customer,
    is_vendor: v.is_vendor,
    phone: v.phone.trim(),
    whatsapp: v.whatsapp.trim(),
    email: v.email.trim(),
    tax_id: v.tax_no.trim(),
    ...clean(profiles(v)),
  };
}

@Injectable({ providedIn: 'root' })
export class PartiesApi {
  private readonly api = inject(ApiClient);

  list(kind: PartyKind, q: string, cursor: string | null, f: { archived?: boolean; groupId?: string } = {}): Observable<Page<PartyRow>> {
    const filter = kind === 'customer' ? { is_customer: true } : { is_vendor: true };
    return this.api.list<PartyRow>('/core/parties', { ...filter, q, cursor, limit: 50, deleted: f.archived || null, customer_group_id: f.groupId || null }, { silent: true });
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

  update(id: string, version: number, input: PartyInput): Observable<Party> {
    return this.api.patch<Party>(`/core/parties/${id}`, patchBody(version, input), { silent: true });
  }

  /** Hides the party from lists and pickers. Refused once it has ledger entries. */
  archive(id: string, version: number): Observable<unknown> {
    return this.api.delete(`/core/parties/${id}?version=${version}`, { silent: true });
  }

  restore(id: string): Observable<unknown> {
    return this.api.post(`/core/parties/${id}/restore`, {}, { silent: true });
  }

  addAddress(id: string, a: PartyAddress): Observable<PartyAddress> {
    return this.api.post<PartyAddress>(`/core/parties/${id}/addresses`, clean(a), { silent: true });
  }

  removeAddress(id: string, addressId: string): Observable<unknown> {
    return this.api.delete(`/core/parties/${id}/addresses/${addressId}`, { silent: true });
  }

  addContact(id: string, c: PartyContact): Observable<PartyContact> {
    return this.api.post<PartyContact>(`/core/parties/${id}/contacts`, clean(c), { silent: true });
  }

  removeContact(id: string, contactId: string): Observable<unknown> {
    return this.api.delete(`/core/parties/${id}/contacts/${contactId}`, { silent: true });
  }

  ledger(id: string, side: LedgerSide, from: string, to: string, cursor: string | null): Observable<LedgerPage> {
    return this.api.get<LedgerPage>(`/acct/parties/${id}/ledger`, { side, from, to, cursor, limit: 100 }, { silent: true });
  }

  openItems(id: string, side: LedgerSide): Observable<PartyOpenItem[]> {
    return this.api.list<PartyOpenItem>(`/acct/parties/${id}/open-items`, { side, limit: 500 }, { silent: true }).pipe(map((p) => p.data));
  }

  writeOff(body: WriteOffRequest, idempotencyKey: string): Observable<{ id: string; doc_no: string; amount: string; party_balance: string }> {
    return this.api.post(`/sales/write-offs`, clean(body), { silent: true, idempotencyKey });
  }

  priceLists(): Observable<{ id: string; name: string }[]> {
    return this.api.get<{ items: { id: string; name: string }[] | null }>('/inventory/price-lists', undefined, { silent: true }).pipe(map((r) => r.items ?? []));
  }

  /** What each customer owes us, or we owe each vendor (receivables and payables aging). */
  balances(kind: PartyKind): Observable<PartyBalances> {
    const page = (cursor: string | null): Observable<AgingPage> =>
      this.api.get<AgingPage>(`/acct/reports/${kind === 'customer' ? 'ar' : 'ap'}-aging`, { limit: 500, cursor }, { silent: true });
    return page(null).pipe(
      expand((r) => (r.next_cursor ? page(r.next_cursor) : EMPTY)),
      reduce<AgingPage, PartyBalances | null>((acc, r) => {
        const out = acc ?? { totals: agingBalance(r.totals), byParty: new Map<string, PartyBalance>() };
        for (const x of r.items ?? []) out.byParty.set(x.party_id, agingBalance(x));
        return out;
      }, null),
      map((b) => b!),
    );
  }
}

export function blankParty(kind: PartyKind): PartyInput {
  return {
    name: '',
    kind: 'organisation',
    phone: '',
    whatsapp: '',
    contact: '',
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
    vendor_days: 0,
    vendor_term_id: '',
    lead_time_days: 0,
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
  if (!Number.isInteger(p.vendor_days) || p.vendor_days < 0 || p.vendor_days > 365) errors['vendor_days'] = 'Days to pay must be between 0 and 365.';
  if (!Number.isInteger(p.lead_time_days) || p.lead_time_days < 0) errors['lead_time_days'] = 'Enter whole days.';
  if (!p.is_customer && !p.is_vendor) errors['role'] = 'Tick at least one.';
  return errors;
}

/** Permissions that open the ledger of a party (GET /acct/parties/{id}/ledger), any one of them. */
export const PARTY_LEDGER_PERMISSIONS = ['acct.receipt.view', 'acct.receipt.create', 'acct.payment.view', 'acct.payment.create', 'reports.credit.view', 'reports.acct.view'];

/** Where a party opens: its account, or its details for someone who may not see money owed. */
export function accountLink(kind: PartyKind, id: string, can: (permission: string) => boolean): string[] {
  if (kind === 'vendor') return PARTY_LEDGER_PERMISSIONS.some(can) ? ['/parties/vendors', id, 'account'] : ['/parties/vendors', id];
  return can('reports.credit.view') || can('acct.receipt.view') ? ['/credit/customers', id] : ['/parties/customers', id];
}
