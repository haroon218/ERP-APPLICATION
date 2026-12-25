import { Injectable, inject } from '@angular/core';
import { Observable, concatMap, from, map, toArray } from 'rxjs';
import { ApiClient, Page } from '../../core/http/api-client';
import { dec } from '../../shared/util/decimal';

/*
 * Tax setup (NEXT C2) on /tax: codes with dated rates (a rate change is a new rate from a date, so old
 * documents keep theirs), groups of codes a line takes, the company's tax settings, assignments to items,
 * categories and parties, and the register and return summary. Rates are percentages ("18" = 18%).
 */

export interface TaxRate {
  id: string;
  effective_from: string;
  rate: string;
}
export interface TaxCode {
  id: string;
  code: string;
  name: string;
  kind: 'tax' | 'withholding' | string;
  treatment: 'standard' | 'zero_rated' | 'exempt' | string;
  compound: boolean;
  recoverable: boolean;
  withholding_base: string;
  active: boolean;
  /** The rate in force today. */
  rate: string | null;
  version: number;
  rates: TaxRate[] | null;
}
export interface TaxCodeBody {
  code: string;
  name: string;
  kind: string;
  treatment: string;
  compound?: boolean;
  recoverable?: boolean;
  withholding_base?: string;
  active?: boolean;
  rate?: string;
  effective_from?: string;
}
export interface TaxGroup {
  id: string;
  code: string;
  name: string;
  region: string;
  active: boolean;
  version: number;
  components: { tax_code_id: string; code: string; name: string; sort_order: number }[] | null;
}
export interface TaxGroupBody {
  code: string;
  name: string;
  region?: string;
  active?: boolean;
  tax_code_ids: string[];
}
export interface TaxSettings {
  rounding: 'line' | 'document' | string;
  decimals: number;
  sales_prices_include_tax: boolean;
  purchase_prices_include_tax: boolean;
  default_sales_group_id: string | null;
  default_purchase_group_id: string | null;
  version: number;
}
export interface TaxAssignment {
  id?: string;
  target_type: 'item' | 'category' | 'party' | string;
  target_id: string;
  sales_group_id: string | null;
  purchase_group_id: string | null;
  exempt: boolean;
  exemption_ref: string;
  withholding_code_id: string | null;
  version?: number;
}
export interface TaxSummary {
  from: string;
  to: string;
  rows: { direction: string; kind: string; tax_code_id: string; code: string; name: string; treatment: string; base: string; amount: string; recoverable: string }[];
  output_tax: string;
  input_tax_recoverable: string;
  net_payable: string;
  withholding_payable: string;
}
export interface TaxEntry {
  id: string;
  doc_date: string;
  direction: string;
  kind: string;
  source_type: string;
  source_id?: string;
  doc_no: string;
  code: string;
  rate: string;
  base: string;
  amount: string;
}

export const TREATMENTS = [
  { value: 'standard', label: 'Taxable' },
  { value: 'zero_rated', label: 'Zero-rated (0%, input tax claimable)' },
  { value: 'exempt', label: 'Exempt (no tax, no input claim)' },
];

/** Why the tax code cannot be saved; null when it can. */
export function taxCodeProblem(v: { code: string; name: string; rate: string; isNew: boolean; treatment: string }): string | null {
  if (!v.code.trim()) return 'Give the tax a short code, e.g. GST18.';
  if (!v.name.trim()) return 'Give the tax a name.';
  if (v.isNew && v.treatment === 'standard' && !dec(v.rate || '0').gt(0)) return 'Enter the rate in percent, e.g. 18.';
  if (dec(v.rate || '0').gt(100)) return 'A rate is a percentage up to 100.';
  return null;
}

/** The rate a code has on a day: the latest rate from on or before it. */
export function rateOn(rates: TaxRate[], day: string): string | null {
  const r = [...rates].filter((x) => x.effective_from.slice(0, 10) <= day).sort((a, b) => b.effective_from.localeCompare(a.effective_from))[0];
  return r ? r.rate : null;
}

/** Text of a group: "GST 18% + Further tax 4%". */
export function groupText(g: Pick<TaxGroup, 'components'>, codes: TaxCode[]): string {
  return (g.components ?? [])
    .slice()
    .sort((a, b) => a.sort_order - b.sort_order)
    .map((c) => {
      const code = codes.find((x) => x.id === c.tax_code_id);
      return code?.rate != null && code.treatment === 'standard' ? `${c.name} ${dec(code.rate).toString()}%` : c.name;
    })
    .join(' + ');
}

/**
 * Pakistan starting set (FBR Sales Tax Act 1990): standard sales tax 18%, further tax 4% on supplies to
 * unregistered buyers, zero-rated (Fifth Schedule) and exempt (Sixth Schedule) supplies, and a group for
 * each. Provincial sales tax on services and income tax withholding are added by hand where they apply.
 */
export const PK_STARTER: { codes: TaxCodeBody[]; groups: { code: string; name: string; codes: string[] }[] } = {
  codes: [
    { code: 'GST18', name: 'Sales tax', kind: 'tax', treatment: 'standard', rate: '18', recoverable: true },
    { code: 'FT4', name: 'Further tax', kind: 'tax', treatment: 'standard', rate: '4', recoverable: false },
    { code: 'ZR', name: 'Zero-rated', kind: 'tax', treatment: 'zero_rated', rate: '0', recoverable: true },
    { code: 'EX', name: 'Exempt', kind: 'tax', treatment: 'exempt', rate: '0', recoverable: false },
  ],
  groups: [
    { code: 'GST', name: 'Sales tax 18%', codes: ['GST18'] },
    { code: 'GST-UNREG', name: 'Sales tax 18% + further tax (unregistered buyer)', codes: ['GST18', 'FT4'] },
    { code: 'ZERO', name: 'Zero-rated', codes: ['ZR'] },
    { code: 'EXEMPT', name: 'Exempt', codes: ['EX'] },
  ],
};

/** The starter codes and groups not set up yet (by code), so the button can be pressed safely twice. */
export function missingStarter(codes: TaxCode[], groups: TaxGroup[]): typeof PK_STARTER {
  const have = new Set(codes.map((c) => c.code));
  const haveG = new Set(groups.map((g) => g.code));
  return { codes: PK_STARTER.codes.filter((c) => !have.has(c.code)), groups: PK_STARTER.groups.filter((g) => !haveG.has(g.code)) };
}

@Injectable({ providedIn: 'root' })
export class TaxApi {
  private readonly api = inject(ApiClient);

  codes(): Observable<TaxCode[]> {
    return this.api.list<TaxCode>('/tax/codes', { limit: 200 }, { silent: true }).pipe(map((p) => p.data));
  }

  code(id: string): Observable<TaxCode> {
    return this.api.get<TaxCode>(`/tax/codes/${id}`, undefined, { silent: true });
  }

  createCode(body: TaxCodeBody): Observable<TaxCode> {
    return this.api.post<TaxCode>('/tax/codes', body, { silent: true });
  }

  updateCode(c: TaxCode, body: TaxCodeBody): Observable<TaxCode> {
    return this.api.put<TaxCode>(`/tax/codes/${c.id}?version=${c.version}`, body, { silent: true });
  }

  addRate(id: string, effectiveFrom: string, rate: string): Observable<TaxCode> {
    return this.api.post<TaxCode>(`/tax/codes/${id}/rates`, { effective_from: effectiveFrom, rate }, { silent: true });
  }

  removeRate(id: string, rateId: string): Observable<void> {
    return this.api.delete<void>(`/tax/codes/${id}/rates/${rateId}`, { silent: true });
  }

  groups(): Observable<TaxGroup[]> {
    return this.api.list<TaxGroup>('/tax/groups', { limit: 200 }, { silent: true }).pipe(map((p) => p.data));
  }

  saveGroup(g: TaxGroup | null, body: TaxGroupBody): Observable<TaxGroup> {
    return g ? this.api.put<TaxGroup>(`/tax/groups/${g.id}?version=${g.version}`, body, { silent: true }) : this.api.post<TaxGroup>('/tax/groups', body, { silent: true });
  }

  settings(): Observable<TaxSettings> {
    return this.api.get<TaxSettings>('/tax/settings', undefined, { silent: true });
  }

  saveSettings(s: TaxSettings): Observable<TaxSettings> {
    return this.api.put<TaxSettings>('/tax/settings', s, { silent: true });
  }

  assignments(): Observable<TaxAssignment[]> {
    return this.api.list<TaxAssignment>('/tax/assignments', { limit: 200 }, { silent: true }).pipe(map((p) => p.data));
  }

  saveAssignment(a: TaxAssignment): Observable<TaxAssignment> {
    return this.api.put<TaxAssignment>(`/tax/assignments/${a.target_type}/${a.target_id}`, a, { silent: true });
  }

  removeAssignment(a: TaxAssignment): Observable<void> {
    return this.api.delete<void>(`/tax/assignments/${a.target_type}/${a.target_id}`, { silent: true });
  }

  summary(fromDay: string, to: string): Observable<TaxSummary> {
    return this.api.get<TaxSummary>('/tax/summary', { from: fromDay, to }, { silent: true });
  }

  register(fromDay: string, to: string, cursor: string | null): Observable<Page<TaxEntry>> {
    return this.api.list<TaxEntry>('/tax/register', { from: fromDay, to, cursor, limit: 100 }, { silent: true });
  }

  /** Creates the missing starter codes, then the groups that use them, one request at a time. */
  addStarter(todo: typeof PK_STARTER, today: string, existing: TaxCode[]): Observable<number> {
    return from(todo.codes).pipe(
      concatMap((c) => this.createCode({ ...c, effective_from: today })),
      toArray(),
      concatMap((made) => {
        const byCode = new Map([...existing, ...made].map((c) => [c.code, c.id]));
        return from(todo.groups).pipe(
          concatMap((g) => this.saveGroup(null, { code: g.code, name: g.name, tax_code_ids: g.codes.map((c) => byCode.get(c)!).filter(Boolean) })),
          toArray(),
          map((gs) => made.length + gs.length),
        );
      }),
    );
  }
}
