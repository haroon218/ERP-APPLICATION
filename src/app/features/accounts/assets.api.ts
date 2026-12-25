import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { ApiClient, Page } from '../../core/http/api-client';
import { clean } from '../../shared/util/body';
import { dec, formatMoney, formatQty, sub } from '../../shared/util/decimal';
import { Sheet } from './sheet';

export type AssetMethod = 'none' | 'straight_line' | 'reducing_balance';
export type AssetStatus = 'draft' | 'active' | 'disposed' | 'cancelled';
export type Acquisition = 'paid' | 'credit' | 'opening';

/** How a kind of asset loses value; an account left empty means the company's posting account. */
export interface AssetCategory {
  id: string;
  name: string;
  method: AssetMethod;
  life_months: number;
  yearly_rate: string;
  asset_account_id: string | null;
  accumulated_account_id: string | null;
  expense_account_id: string | null;
  is_active: boolean;
  assets: number;
  version: number;
}
export type AssetCategoryInput = Partial<Omit<AssetCategory, 'id' | 'assets'>>;

export interface AssetEvent {
  kind: 'acquired' | 'depreciation' | 'disposed' | 'cancelled';
  date: string;
  month: string | null;
  amount: string;
  book_value: string;
  journal_id: string | null;
  journal_no: string;
  run_id: string | null;
  run_no: string;
}

export interface Asset {
  id: string;
  code: string;
  name: string;
  category_id: string;
  category_name: string;
  status: AssetStatus;
  serial_no: string;
  tag: string;
  branch_id: string | null;
  branch_name: string;
  warehouse_id: string | null;
  warehouse_name: string;
  custodian: string;
  project_id: string | null;
  project_name: string;
  notes: string;
  purchase_date: string;
  in_service_date: string;
  cost: string;
  salvage: string;
  method: AssetMethod;
  life_months: number;
  yearly_rate: string;
  accumulated: string;
  book_value: string;
  depreciated_to: string | null;
  acquisition: Acquisition;
  paid_from_account_id: string | null;
  paid_from: string;
  vendor_id: string | null;
  vendor_name: string;
  due_date: string | null;
  opening_date: string | null;
  opening_accumulated: string;
  posted_on: string | null;
  journal_id: string | null;
  disposal_kind: 'sale' | 'scrap' | '';
  disposed_on: string | null;
  proceeds: string;
  gain: string;
  disposal_note: string;
  disposal_journal_id: string | null;
  cancel_reason: string;
  reversal_journal_id: string | null;
  version: number;
  history?: AssetEvent[];
}

export interface AssetInput {
  name: string;
  category_id?: string;
  serial_no?: string;
  tag?: string;
  branch_id?: string | null;
  warehouse_id?: string | null;
  custodian?: string;
  project_id?: string | null;
  notes?: string;
  purchase_date?: string;
  in_service_date?: string;
  cost?: string;
  salvage?: string;
  method?: AssetMethod;
  life_months?: number;
  yearly_rate?: string;
  acquisition?: Acquisition;
  paid_from_account_id?: string | null;
  vendor_id?: string | null;
  due_date?: string;
  opening_date?: string;
  opening_accumulated?: string;
  draft?: boolean;
  version?: number;
}

export interface DepreciationLine {
  asset_id: string;
  code: string;
  name: string;
  category_name: string;
  from_month: string;
  to_month: string;
  months: number;
  cost: string;
  accumulated_before: string;
  amount: string;
  book_value: string;
}
export interface DepreciationPreview {
  month: string;
  post_on: string;
  total: string;
  lines: DepreciationLine[] | null;
  last_month: string | null;
  locked: boolean;
}
export interface DepreciationRun {
  id: string;
  doc_no: string;
  month: string;
  posted_on: string;
  amount: string;
  asset_count: number;
  journal_id: string;
  status: 'posted' | 'undone';
  can_undo: boolean;
  undo_reason: string;
  reversal_journal_id: string | null;
  created_at: string;
  lines?: DepreciationLine[];
}

export interface DisposalFigures {
  date: string;
  cost: string;
  depreciation: string;
  accumulated: string;
  book_value: string;
  proceeds: string;
  gain: string;
}
export interface DisposalInput {
  kind: 'sale' | 'scrap';
  date: string;
  proceeds?: string;
  account_id?: string | null;
  note?: string;
}

export interface AssetRegister {
  as_of: string;
  cost: string;
  accumulated: string;
  book_value: string;
  categories: { id: string; name: string; cost: string; accumulated: string; book_value: string; assets: { id: string; code: string; name: string; in_service_date: string; cost: string; accumulated: string; book_value: string }[] | null }[] | null;
  accounts: { id: string; code: string; name: string; register: string; ledger: string; difference: string }[] | null;
  agrees: boolean;
}

export interface AssetFilter {
  status?: string | null;
  category_id?: string | null;
  q?: string;
}

export const METHODS: { value: AssetMethod; label: string }[] = [
  { value: 'straight_line', label: 'Straight line: the same each month' },
  { value: 'reducing_balance', label: 'Reducing balance: a yearly % of what is left' },
  { value: 'none', label: 'Not depreciated (land)' },
];

export const ACQUISITIONS: { value: Acquisition; label: string }[] = [
  { value: 'paid', label: 'Paid from cash or bank' },
  { value: 'credit', label: 'Bought on credit' },
  { value: 'opening', label: 'Already owned (opening balance)' },
];

export const ASSET_STATUS: Record<string, { label: string; tone: 'success' | 'neutral' | 'danger' | 'info' }> = {
  draft: { label: 'Draft', tone: 'neutral' },
  active: { label: 'In use', tone: 'success' },
  disposed: { label: 'Disposed of', tone: 'info' },
  cancelled: { label: 'Cancelled', tone: 'danger' },
};

/** 60 → "5 years", 30 → "2 years 6 months". */
export function lifeText(months: number): string {
  const y = Math.floor(months / 12);
  const m = months % 12;
  return [y ? `${y} ${y === 1 ? 'year' : 'years'}` : '', m ? `${m} ${m === 1 ? 'month' : 'months'}` : ''].filter(Boolean).join(' ');
}

/** "Straight line over 5 years", "Reducing balance, 20% a year", "Not depreciated". */
export function methodText(x: { method: string; life_months: number; yearly_rate: string }): string {
  if (x.method === 'straight_line') return `Straight line over ${lifeText(x.life_months)}`;
  if (x.method === 'reducing_balance') return `Reducing balance, ${formatQty(x.yearly_rate, 4)}% a year`;
  return 'Not depreciated';
}

/** "2027-01-01" → "January 2027". */
export function monthText(date: string | null | undefined): string {
  if (!date) return '';
  return new Date(`${date.slice(0, 7)}-15T12:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

/** The month after `date` as YYYY-MM. */
export function nextMonth(date: string): string {
  const [y, m] = date.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
}

/** What is wrong with a method and its numbers, or null. */
export function methodProblem(method: string | null, life: string, rate: string): string | null {
  if (!method) return 'Choose how it loses value.';
  if (method === 'straight_line' && !(/^\d+$/.test(life) && +life > 0)) return 'Enter the useful life in whole months, e.g. 60 for five years.';
  if (method === 'reducing_balance' && !(dec(rate).gt(0) && dec(rate).lte(100))) return 'Enter a yearly rate between 0 and 100 percent.';
  return null;
}

/** The form's fields as typed. */
export interface AssetForm {
  name: string;
  category: string | null;
  serial: string;
  tag: string;
  branch: string | null;
  warehouse: string | null;
  custodian: string;
  project: string | null;
  notes: string;
  purchased: string;
  inService: string;
  cost: string;
  salvage: string;
  method: AssetMethod | null;
  life: string;
  rate: string;
  acquisition: Acquisition;
  paidFrom: string | null;
  vendor: string | null;
  due: string;
  openingDate: string;
  openingAccumulated: string;
}

/** The first thing missing or wrong, in words; null when it can be saved. */
export function assetProblem(f: AssetForm): string | null {
  if (!f.name.trim()) return 'Give the asset a name.';
  if (!f.category) return 'Choose a category.';
  if (!f.purchased) return 'Enter the date it was bought.';
  if (f.inService && f.inService < f.purchased) return 'It cannot be in use before it was bought.';
  if (!dec(f.cost).gt(0)) return 'Enter what it cost.';
  if (dec(f.salvage).gte(dec(f.cost)) && dec(f.salvage).gt(0)) return 'The value at the end must be below the cost.';
  const m = methodProblem(f.method, f.life, f.rate);
  if (m) return m;
  if (f.acquisition === 'paid' && !f.paidFrom) return 'Choose the cash or bank account it was paid from.';
  if (f.acquisition === 'credit' && !f.vendor) return 'Choose the vendor it was bought from.';
  if (f.acquisition === 'opening') {
    if (!f.openingDate) return 'Enter the day your opening balances are for.';
    if (dec(f.openingAccumulated).gt(sub(f.cost, f.salvage || '0'))) return 'The depreciation so far cannot take it below its value at the end.';
  }
  return null;
}

/** Name, place, custodian and notes: all that can change once an asset is posted. */
export function descriptiveBody(f: AssetForm): AssetInput {
  return clean({
    name: f.name.trim(),
    serial_no: f.serial.trim(),
    tag: f.tag.trim(),
    branch_id: f.branch,
    warehouse_id: f.warehouse,
    custodian: f.custodian.trim(),
    project_id: f.project,
    notes: f.notes.trim(),
  });
}

/** The whole asset. Only the fields of the chosen method and of how it was got are sent. */
export function assetBody(f: AssetForm): AssetInput {
  return clean({
    ...descriptiveBody(f),
    category_id: f.category ?? undefined,
    purchase_date: f.purchased,
    in_service_date: f.inService,
    cost: f.cost,
    salvage: f.salvage,
    method: f.method ?? undefined,
    ...(f.method === 'straight_line' ? { life_months: +f.life } : {}),
    ...(f.method === 'reducing_balance' ? { yearly_rate: f.rate } : {}),
    acquisition: f.acquisition,
    ...(f.acquisition === 'paid' ? { paid_from_account_id: f.paidFrom } : {}),
    ...(f.acquisition === 'credit' ? { vendor_id: f.vendor, due_date: f.due } : {}),
    ...(f.acquisition === 'opening' ? { opening_date: f.openingDate, opening_accumulated: f.openingAccumulated } : {}),
  });
}

/** "Gain of 500.00", "Loss of 4,000.00", "No gain or loss". */
export function gainText(gain: string): string {
  const g = dec(gain);
  return g.eq(0) ? 'No gain or loss' : g.gt(0) ? `Gain of ${formatMoney(g)}` : `Loss of ${formatMoney(g.abs())}`;
}

/** The register as at a day: assets under their category, then the ledger accounts beside it. */
export function registerSheets(r: AssetRegister): Sheet[] {
  return [
    {
      label: 'Asset register',
      columns: [{ label: 'Asset' }, { label: 'In use from', width: '120px' }, { label: 'Cost', num: true, width: '150px' }, { label: 'Depreciation', num: true, width: '150px' }, { label: 'Book value', num: true, width: '150px' }],
      rows: [
        ...(r.categories ?? []).flatMap((c) => [
          { kind: 'head' as const, cells: [c.name] },
          ...(c.assets ?? []).map((a) => ({ kind: 'line' as const, cells: [a.name, a.in_service_date, a.cost, a.accumulated, a.book_value], note: a.code, link: { route: `/accounts/assets/${a.id}` } })),
          { kind: 'sub' as const, cells: [`Total ${c.name}`, null, c.cost, c.accumulated, c.book_value] },
        ]),
        { kind: 'total', cells: ['All assets', null, r.cost, r.accumulated, r.book_value] },
      ],
    },
    {
      label: 'Against the books',
      columns: [{ label: 'Account' }, { label: 'Register', num: true, width: '150px' }, { label: 'Ledger', num: true, width: '150px' }, { label: 'Difference', num: true, width: '150px' }],
      rows: (r.accounts ?? []).map((a) => ({ kind: 'line' as const, cells: [a.name, a.register, a.ledger, a.difference], note: a.code })),
    },
  ];
}

const BASE = '/acct/fixed-assets';

@Injectable({ providedIn: 'root' })
export class AssetsApi {
  private readonly api = inject(ApiClient);

  categories(): Observable<AssetCategory[]> {
    return this.api.list<AssetCategory>(`${BASE}/categories`, undefined, { silent: true }).pipe(map((p) => p.data));
  }
  saveCategory(id: string | null, body: AssetCategoryInput): Observable<AssetCategory> {
    return id ? this.api.put<AssetCategory>(`${BASE}/categories/${id}`, clean(body), { silent: true }) : this.api.post<AssetCategory>(`${BASE}/categories`, clean(body), { silent: true });
  }

  list(f: AssetFilter, cursor: string | null): Observable<Page<Asset>> {
    return this.api.list<Asset>(BASE, { status: f.status || null, category_id: f.category_id || null, q: f.q?.trim() || null, cursor, limit: 100 }, { silent: true });
  }
  get(id: string): Observable<Asset> {
    return this.api.get<Asset>(`${BASE}/${id}`, undefined, { silent: true });
  }
  add(body: AssetInput, idempotencyKey: string): Observable<Asset> {
    return this.api.post<Asset>(BASE, body, { silent: true, idempotencyKey });
  }
  update(id: string, body: AssetInput): Observable<Asset> {
    return this.api.put<Asset>(`${BASE}/${id}`, body, { silent: true });
  }
  post(id: string, idempotencyKey: string): Observable<Asset> {
    return this.api.post<Asset>(`${BASE}/${id}/post`, undefined, { silent: true, idempotencyKey });
  }
  cancel(id: string, reason: string): Observable<Asset> {
    return this.api.post<Asset>(`${BASE}/${id}/cancel`, { reason }, { silent: true });
  }
  disposal(id: string, date: string): Observable<DisposalFigures> {
    return this.api.get<DisposalFigures>(`${BASE}/${id}/disposal`, { date }, { silent: true });
  }
  dispose(id: string, body: DisposalInput, idempotencyKey: string): Observable<Asset> {
    return this.api.post<Asset>(`${BASE}/${id}/dispose`, clean(body), { silent: true, idempotencyKey });
  }

  register(asOf: string): Observable<AssetRegister> {
    return this.api.get<AssetRegister>(`${BASE}/register`, { as_of: asOf }, { silent: true });
  }

  preview(month: string): Observable<DepreciationPreview> {
    return this.api.get<DepreciationPreview>(`${BASE}/depreciation/preview`, { month }, { silent: true });
  }
  runs(cursor: string | null): Observable<Page<DepreciationRun>> {
    return this.api.list<DepreciationRun>(`${BASE}/depreciation/runs`, { cursor, limit: 50 }, { silent: true });
  }
  run(id: string): Observable<DepreciationRun> {
    return this.api.get<DepreciationRun>(`${BASE}/depreciation/runs/${id}`, undefined, { silent: true });
  }
  postRun(month: string, idempotencyKey: string): Observable<DepreciationRun> {
    return this.api.post<DepreciationRun>(`${BASE}/depreciation/runs`, { month }, { silent: true, idempotencyKey });
  }
  undoRun(id: string, reason: string): Observable<DepreciationRun> {
    return this.api.post<DepreciationRun>(`${BASE}/depreciation/runs/${id}/undo`, { reason }, { silent: true });
  }
}
