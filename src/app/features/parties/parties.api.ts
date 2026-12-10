import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { ApiClient, Page } from '../../core/http/api-client';

export type PartyKind = 'customer' | 'vendor';

export interface PartyRow {
  id: string;
  code: string;
  name: string;
  phone?: string | null;
  city?: string | null;
  is_customer: boolean;
  is_vendor: boolean;
  balance: string;
  credit_limit: string;
  credit_days: number;
  status: string;
  version: number;
}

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
}

export interface PartyDetail extends PartyInput {
  id: string;
  code: string;
  version: number;
}

@Injectable({ providedIn: 'root' })
export class PartiesApi {
  private readonly api = inject(ApiClient);

  list(kind: PartyKind, q: string, cursor: string | null): Observable<Page<PartyRow>> {
    const filter = kind === 'customer' ? { is_customer: true } : { is_vendor: true };
    return this.api.list<PartyRow>('/core/parties', { ...filter, q, cursor, limit: 50, sort: 'name' }, { silent: true });
  }

  get(id: string): Observable<PartyDetail> {
    return this.api.get<PartyDetail>(`/core/parties/${id}`, undefined, { silent: true });
  }

  create(input: PartyInput): Observable<{ id: string }> {
    return this.api.post<{ id: string }>('/core/parties', input, { silent: true });
  }

  update(id: string, version: number, input: PartyInput): Observable<{ id: string }> {
    return this.api.patch<{ id: string }>(`/core/parties/${id}`, { ...input, version }, { silent: true });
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
