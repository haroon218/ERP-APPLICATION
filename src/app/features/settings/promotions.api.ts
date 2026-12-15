import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { ApiClient } from '../../core/http/api-client';
import { ItemRef } from '../../shared/data/lookup.api';
import { dec, toFixed } from '../../shared/util/decimal';

/** inventory.Promotion (X1, ADR-0047). */
export type PromoKind = 'percent' | 'fixed' | 'buy_x_get_y' | 'mix_match';

export interface PromoRule {
  item_ids?: string[];
  category_ids?: string[];
  /** Trade scheme (X2): only customers in these groups get it, on sales; empty = everyone, at the till too. */
  customer_group_ids?: string[];
  min_qty: string;
  percent: string;
  amount: string;
  buy_qty: string;
  get_qty: string;
  mix_qty: string;
  mix_price: string;
  days?: number;
  from_time?: string;
  to_time?: string;
}

export interface PromotionRow {
  id: string;
  name: string;
  kind: PromoKind;
  rule: PromoRule;
  valid_from: string | null;
  valid_to: string | null;
  priority: number;
  is_active: boolean;
}

/** The form. `value` is the percent, the amount off, or the set price; buy/get and set size are counts. */
export interface PromoDraft {
  id: string;
  name: string;
  kind: PromoKind;
  value: string;
  buy: string;
  get: string;
  size: string;
  min_qty: string;
  items: ItemRef[];
  category_ids: string[];
  group_ids: string[];
  valid_from: string;
  valid_to: string;
  days: number;
  from_time: string;
  to_time: string;
  priority: string;
}

export const PROMO_KINDS: PromoKind[] = ['percent', 'fixed', 'buy_x_get_y', 'mix_match'];

export const blankPromo = (): PromoDraft => ({
  id: '', name: '', kind: 'percent', value: '', buy: '2', get: '1', size: '3', min_qty: '', items: [], category_ids: [], group_ids: [],
  valid_from: '', valid_to: '', days: 127, from_time: '', to_time: '', priority: '0',
});

const day = (t: string | null): string => (t ? t.slice(0, 10) : '');
const num = (v: string | undefined): string => (v && dec(v).gt(0) ? trim(v) : '');
const trim = (v: string): string => (v.includes('.') ? v.replace(/0+$/, '').replace(/\.$/, '') : v);

/** A stored promotion as the form; its items come back as ids and are named by the caller. */
export function promoToDraft(p: PromotionRow, items: ItemRef[]): PromoDraft {
  const r = p.rule;
  const value = p.kind === 'percent' ? r.percent : p.kind === 'fixed' ? r.amount : p.kind === 'mix_match' ? r.mix_price : '';
  return {
    id: p.id, name: p.name, kind: p.kind, value: num(value), buy: num(r.buy_qty) || '2', get: num(r.get_qty) || '1', size: num(r.mix_qty) || '3',
    min_qty: num(r.min_qty), items, category_ids: [...(r.category_ids ?? [])], group_ids: [...(r.customer_group_ids ?? [])], valid_from: day(p.valid_from), valid_to: day(p.valid_to),
    days: r.days || 127, from_time: r.from_time ?? '', to_time: r.to_time ?? '', priority: String(p.priority ?? 0),
  };
}

/** What is missing or wrong, as a translation key, or null. */
export function promoProblem(d: PromoDraft): string | null {
  if (!d.name.trim()) return 'name';
  const v = dec(d.value || '0');
  switch (d.kind) {
    case 'percent':
      if (!v.gt(0) || v.gt(100)) return 'percent';
      break;
    case 'fixed':
      if (!v.gt(0)) return 'amount';
      break;
    case 'buy_x_get_y':
      if (!dec(d.buy || '0').gt(0) || !dec(d.get || '0').gt(0)) return 'buyGet';
      break;
    case 'mix_match':
      if (!/^\d+$/.test(d.size) || Number(d.size) < 2) return 'size';
      if (!v.gt(0)) return 'setPrice';
      break;
  }
  if (!d.days) return 'days';
  if (!!d.from_time !== !!d.to_time) return 'times';
  if (d.from_time && d.from_time === d.to_time) return 'times';
  if (d.valid_from && d.valid_to && d.valid_to < d.valid_from) return 'dates';
  return null;
}

/** The body the server takes (POST /inventory/promotions, PUT /inventory/promotions/{id}). */
export function promoBody(d: PromoDraft): Omit<PromotionRow, 'id' | 'is_active'> {
  const v = d.value || '0';
  const rule: PromoRule = {
    min_qty: d.min_qty || '0',
    percent: d.kind === 'percent' ? v : '0',
    amount: d.kind === 'fixed' ? v : '0',
    buy_qty: d.kind === 'buy_x_get_y' ? d.buy : '0',
    get_qty: d.kind === 'buy_x_get_y' ? d.get : '0',
    mix_qty: d.kind === 'mix_match' ? d.size : '0',
    mix_price: d.kind === 'mix_match' ? v : '0',
    ...(d.items.length ? { item_ids: d.items.map((i) => i.id) } : {}),
    ...(d.category_ids.length ? { category_ids: d.category_ids } : {}),
    ...(d.group_ids.length ? { customer_group_ids: d.group_ids } : {}),
    ...(d.days !== 127 ? { days: d.days } : {}),
    ...(d.from_time ? { from_time: d.from_time, to_time: d.to_time } : {}),
  };
  const at = (s: string) => (s ? `${s}T00:00:00Z` : null);
  return { name: d.name.trim(), kind: d.kind, rule, valid_from: at(d.valid_from), valid_to: at(d.valid_to), priority: Number(d.priority) || 0 };
}

/** One line saying what the promotion gives, for the list: "10% off", "2 + 1 free", "any 3 for 200". */
export function promoOffer(p: PromotionRow): { key: string; params: Record<string, string> } {
  const r = p.rule;
  switch (p.kind) {
    case 'percent':
      return { key: 'offerPercent', params: { pct: trim(r.percent) } };
    case 'fixed':
      return { key: 'offerFixed', params: { amount: toFixed(r.amount, 2) } };
    case 'buy_x_get_y':
      return { key: 'offerBuyGet', params: { buy: trim(r.buy_qty), get: trim(r.get_qty) } };
    default:
      return { key: 'offerMix', params: { n: trim(r.mix_qty), price: toFixed(r.mix_price, 2) } };
  }
}

@Injectable({ providedIn: 'root' })
export class PromotionsApi {
  private readonly api = inject(ApiClient);

  list(): Observable<PromotionRow[]> {
    return this.api.list<PromotionRow>('/inventory/promotions', undefined, { silent: true }).pipe(map((p) => p.data));
  }
  save(id: string, body: ReturnType<typeof promoBody>): Observable<PromotionRow> {
    return id
      ? this.api.put<PromotionRow>(`/inventory/promotions/${id}`, body, { silent: true })
      : this.api.post<PromotionRow>('/inventory/promotions', body, { silent: true });
  }
  setActive(id: string, active: boolean): Observable<void> {
    return this.api.put<void>(`/inventory/promotions/${id}/active`, { is_active: active }, { silent: true });
  }
}
