import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { ApiClient, Page } from '../../core/http/api-client';
import { clean } from '../../shared/util/body';
import { dec, sum, toFixed } from '../../shared/util/decimal';

/** projects.Budget: planned cost per cost type. */
export interface Budget {
  material: string;
  labor: string;
  subcontract: string;
  other: string;
}

/** projects.BoqLine: work the customer pays for by quantity. */
export interface BoqLine {
  id?: string;
  description: string;
  uom: string;
  qty: string;
  rate: string;
  billed_qty?: string;
}

export interface Totals {
  billed: string;
  material: string;
  labor: string;
  subcontract: string;
  other: string;
  cost: string;
  profit: string;
  hours: string;
  /** Time and costs to bill on that no bill has taken yet. */
  unbilled: string;
  /** Held by the customer. */
  retention_receivable: string;
  /** Held from subcontractors. */
  retention_payable: string;
}

export interface Project {
  id: string;
  code: string;
  name: string;
  customer_id: string | null;
  customer_name: string;
  warehouse_id: string | null;
  status: 'open' | 'closed';
  start_date: string | null;
  end_date: string | null;
  contract_value: string;
  retention_pct: string;
  budget: Budget;
  notes: string;
  totals: Totals;
  /** What the customer has paid ahead (a retainer); the next bill uses it. */
  customer_advance: string;
  boq?: BoqLine[];
}

export interface ProjectInput {
  code: string;
  name: string;
  customer_id?: string | null;
  warehouse_id?: string | null;
  status?: string;
  start_date?: string | null;
  end_date?: string | null;
  contract_value: string;
  retention_pct: string;
  budget: Budget;
  notes?: string;
  boq?: BoqLine[];
}

export type EntryKind = 'material' | 'subcontract' | 'labor' | 'expense' | 'bill' | 'retention_release' | 'retention_bill' | 'time_bill';

export const KIND_LABEL: Record<EntryKind, string> = {
  material: 'Material issued',
  subcontract: 'Subcontractor bill',
  labor: 'Timesheet',
  expense: 'Other cost',
  bill: 'Progress bill',
  retention_release: 'Retention released',
  retention_bill: 'Retention billed',
  time_bill: 'Time and costs billed',
};

export interface EntryLineInput {
  item_id?: string;
  boq_line_id?: string;
  worker?: string;
  qty: string;
  rate?: string;
  /** What the customer pays per hour; blank = not billed on. */
  bill_rate?: string;
}

export interface EntryInput {
  kind: EntryKind;
  date: string;
  party_id?: string;
  warehouse_id?: string;
  description?: string;
  amount?: string;
  paid_from?: string;
  /** A cost the customer pays back on the next time-and-costs bill. */
  billable?: boolean;
  lines?: EntryLineInput[];
}

export interface Entry {
  id: string;
  project_id: string;
  project_code: string;
  kind: EntryKind;
  doc_no: string;
  date: string;
  party_name: string;
  description: string;
  amount: string;
  retention: string;
  hours: string;
  /** What the customer will be billed for this entry. */
  billable_amount: string;
  billed: boolean;
}

export interface EntryLine {
  item_id?: string;
  boq_line_id?: string;
  text: string;
  qty: string;
  rate: string;
  bill_rate: string;
  amount: string;
}

/** GET /projects/entries/{id}: the entry with its lines and the journal it posted. */
export interface EntryDetail extends Entry {
  party_id: string | null;
  journal_id: string | null;
  lines: EntryLine[] | null;
}

/** Bills go to the customer; the rest is cost or money held back. */
export function isBill(kind: EntryKind): boolean {
  return kind === 'bill' || kind === 'time_bill' || kind === 'retention_bill';
}

/** Cost against budget, in whole percent; null without a budget. */
export function budgetUsed(p: Pick<Project, 'budget' | 'totals'>): number | null {
  const b = sum([p.budget.material, p.budget.labor, p.budget.subcontract, p.budget.other]);
  return b.gt(0) ? Number(dec(p.totals.cost || '0').div(b).times(100).toFixed(0)) : null;
}

/** Part of the contract that is billed, in whole percent; null without a contract value. */
export function billedPct(p: Pick<Project, 'contract_value' | 'totals'>): number | null {
  const c = dec(p.contract_value || '0');
  return c.gt(0) ? Number(dec(p.totals.billed || '0').div(c).times(100).toFixed(0)) : null;
}

/** Sums over the projects in a list. */
export function projectSums(rows: Project[]): { contract: string; billed: string; cost: string; profit: string; unbilled: string; held: string; over: number } {
  const add = (pick: (p: Project) => string): string => sum(rows.map((p) => pick(p) || '0')).toString();
  return {
    contract: add((p) => p.contract_value),
    billed: add((p) => p.totals.billed),
    cost: add((p) => p.totals.cost),
    profit: add((p) => p.totals.profit),
    unbilled: add((p) => p.totals.unbilled),
    held: add((p) => p.totals.retention_receivable),
    over: rows.filter((p) => (budgetUsed(p) ?? 0) > 100).length,
  };
}

/** The four cost types of a project against their budget. */
export function budgetRows(p: Pick<Project, 'budget' | 'totals'>): { label: string; budget: string; actual: string; left: string; used: string }[] {
  const row = (label: string, budget: string, actual: string) => {
    const b = dec(budget || '0');
    const a = dec(actual || '0');
    return { label, budget, actual, left: b.minus(a).toString(), used: b.gt(0) ? toFixed(a.div(b).times(100), 0) : '' };
  };
  return [
    row('Materials', p.budget.material, p.totals.material),
    row('Labour', p.budget.labor, p.totals.labor),
    row('Subcontractors', p.budget.subcontract, p.totals.subcontract),
    row('Other', p.budget.other, p.totals.other),
  ];
}

/** What is held back from an amount at the project's retention percentage. */
export function retentionOf(amount: string, pct: string): string {
  return toFixed(dec(amount || '0').times(dec(pct || '0')).div(100), 2);
}

/** What stops a project from being saved, or null. */
export function projectProblem(code: string, name: string, retentionPct: string, boq: { description: string; qty: string; rate: string }[]): string | null {
  if (!code.trim() || !name.trim()) return 'Give the project a code and a name.';
  const pct = dec(retentionPct || '0');
  if (pct.lt(0) || pct.gt(100)) return 'Retention is a percentage from 0 to 100.';
  if (boq.some((l) => !l.description.trim() || !dec(l.qty || '0').gt(0) || l.rate === '')) return 'Every line of the bill of quantities needs a description, a quantity and a rate.';
  return null;
}

/** What stops an entry from being posted, or null. */
export function entryProblem(e: EntryInput): string | null {
  const positive = (v?: string) => !!v && dec(v).gt(0);
  const lines = e.lines ?? [];
  switch (e.kind) {
    case 'material':
      if (!lines.length) return 'Add the material issued.';
      return lines.every((l) => l.item_id && positive(l.qty)) ? null : 'Every material needs a quantity.';
    case 'labor':
      if (!lines.length) return 'Add the hours worked.';
      return lines.every((l) => l.worker?.trim() && positive(l.qty) && l.rate !== '' && l.rate !== undefined) ? null : 'Every line needs who worked, the hours and the rate per hour.';
    case 'bill':
      return lines.length && lines.every((l) => positive(l.qty)) ? null : 'Give the quantity done on at least one line.';
    case 'subcontract':
    case 'retention_release':
      if (!e.party_id) return 'Choose the subcontractor.';
      return positive(e.amount) ? null : 'Give the amount.';
    case 'expense':
      if (!e.description?.trim()) return 'Say what the money was spent on.';
      return positive(e.amount) ? null : 'Give the amount.';
    case 'retention_bill':
      return positive(e.amount) ? null : 'Give the amount.';
    case 'time_bill':
      return null;
  }
}

@Injectable({ providedIn: 'root' })
export class ProjectsApi {
  private readonly api = inject(ApiClient);

  list(status = ''): Observable<Project[]> {
    return this.api.get<{ items: Project[] | null }>('/projects', { status: status || undefined }, { silent: true }).pipe(map((r) => r.items ?? []));
  }

  get(id: string): Observable<Project> {
    return this.api.get<Project>(`/projects/${id}`, undefined, { silent: true });
  }

  create(body: ProjectInput, idempotencyKey: string): Observable<Project> {
    return this.api.post<Project>('/projects', clean(body), { silent: true, idempotencyKey });
  }

  update(id: string, body: ProjectInput): Observable<Project> {
    return this.api.put<Project>(`/projects/${id}`, clean(body), { silent: true });
  }

  entryPage(f: { project_id?: string; kind?: string | null }, cursor: string | null): Observable<Page<Entry>> {
    return this.api.list<Entry>('/projects/entries', { project_id: f.project_id, kind: f.kind, cursor, limit: 50 }, { silent: true });
  }

  entry(id: string): Observable<EntryDetail> {
    return this.api.get<EntryDetail>(`/projects/entries/${id}`, undefined, { silent: true });
  }

  entries(projectId: string): Observable<Entry[]> {
    return this.api.get<{ items: Entry[] | null }>('/projects/entries', { project_id: projectId, limit: 200 }, { silent: true }).pipe(map((r) => r.items ?? []));
  }

  addEntry(projectId: string, body: EntryInput, idempotencyKey: string): Observable<Entry> {
    return this.api.post<Entry>(`/projects/${projectId}/entries`, clean(body), { silent: true, idempotencyKey });
  }
}
