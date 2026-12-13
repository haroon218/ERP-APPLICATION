import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { ApiClient } from '../../core/http/api-client';
import { ItemRef, toItemRef } from '../../shared/data/lookup.api';
import { dec, toFixed } from '../../shared/util/decimal';

/** inventory.Deal (R2, ADR-0039). */
export interface DealRow {
  item_id: string;
  code: string;
  name: string;
  price: string;
  list_value: string;
  window: { days: number; from_time: string; to_time: string; valid_from: string; valid_to: string; is_active: boolean };
  slots: {
    id: string;
    name: string;
    pick: number;
    parts: { id: string; item_id: string; item_name: string; qty: string; upgrade: string; list_price: string }[];
  }[];
}

export interface PartDraft {
  id: string;
  item: ItemRef | null;
  qty: string;
  upgrade: string;
}

export interface SlotDraft {
  id: string;
  name: string;
  pick: string;
  parts: PartDraft[];
}

export interface DealDraft {
  item_id: string;
  code: string;
  name: string;
  price: string;
  days: number;
  from_time: string;
  to_time: string;
  valid_from: string;
  valid_to: string;
  is_active: boolean;
  slots: SlotDraft[];
}

/** Monday first, as the server's bits: Monday = 1 … Sunday = 64. */
export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export const blankPart = (): PartDraft => ({ id: '', item: null, qty: '1', upgrade: '0' });
export const blankSlot = (name = ''): SlotDraft => ({ id: '', name, pick: '1', parts: [blankPart()] });
export const blankDeal = (): DealDraft => ({
  item_id: '', code: '', name: '', price: '', days: 127, from_time: '', to_time: '', valid_from: '', valid_to: '', is_active: true,
  slots: [blankSlot('Main'), blankSlot('Drink')],
});

export function dealToDraft(d: DealRow): DealDraft {
  return {
    item_id: d.item_id,
    code: d.code,
    name: d.name,
    price: d.price,
    ...d.window,
    slots: d.slots.map((s) => ({
      id: s.id,
      name: s.name,
      pick: String(s.pick),
      parts: s.parts.map((p) => ({ id: p.id, item: toItemRef({ id: p.item_id, code: '', name: p.item_name, sale_price: p.list_price }), qty: p.qty, upgrade: p.upgrade })),
    })),
  };
}

/** What is wrong before saving, or null. */
export function dealProblem(d: DealDraft): string | null {
  if (!d.name.trim()) return 'Give the deal a name, for example Lunch Deal.';
  if (d.price === '' || dec(d.price).lt(0)) return 'Give the deal a price.';
  if (!d.days) return 'Pick at least one day.';
  if (!!d.from_time !== !!d.to_time) return 'Give both a start and an end time, or neither.';
  if (d.from_time && d.from_time === d.to_time) return 'The start and end time are the same.';
  if (d.valid_from && d.valid_to && d.valid_to < d.valid_from) return 'The last day is before the first day.';
  const slots = d.slots.filter((s) => s.name.trim() || s.parts.some((p) => p.item));
  if (!slots.length) return 'Add at least one part, for example Main and Drink.';
  const names = new Set<string>();
  for (const s of slots) {
    const name = s.name.trim();
    if (!name) return 'Every part needs a name, for example Drink.';
    if (names.has(name.toLowerCase())) return `Two parts are called ${name}.`;
    names.add(name.toLowerCase());
    const pick = Number(s.pick);
    if (!Number.isInteger(pick) || pick < 1 || pick > 20) return `${name}: pick 1 to 20.`;
    const items = s.parts.filter((p) => p.item).map((p) => p.item!.id);
    if (!items.length) return `${name}: add at least one item to choose from.`;
    if (new Set(items).size !== items.length) return `${name}: an item is listed twice.`;
  }
  return null;
}

/** POST/PUT /inventory/deals body. Empty parts and empty slots are left out. */
export function dealBody(d: DealDraft) {
  return {
    code: d.code.trim(),
    name: d.name.trim(),
    price: d.price,
    window: { days: d.days, from_time: d.from_time, to_time: d.to_time, valid_from: d.valid_from, valid_to: d.valid_to, is_active: d.is_active },
    slots: d.slots
      .filter((s) => s.name.trim() || s.parts.some((p) => p.item))
      .map((s) => ({
        ...(s.id ? { id: s.id } : {}),
        name: s.name.trim(),
        pick: Number(s.pick),
        parts: s.parts
          .filter((p) => p.item)
          .map((p) => ({ ...(p.id ? { id: p.id } : {}), item_id: p.item!.id, qty: p.qty || '1', upgrade: p.upgrade || '0' })),
      })),
  };
}

/** What the cheapest picks would cost one by one (the screen's "worth" line before saving). */
export function listValue(d: DealDraft): string {
  let v = dec(0);
  for (const s of d.slots) {
    const prices = s.parts.filter((p) => p.item).map((p) => dec(p.item!.sale_price || '0').times(dec(p.qty || '1')));
    if (prices.length) v = v.plus(prices.reduce((a, b) => (b.lt(a) ? b : a)).times(Number(s.pick) || 0));
  }
  return toFixed(v, 2);
}

/** "Mon–Fri 12:00–16:00", "Every day", "Sat, Sun". */
export function windowText(w: { days: number; from_time: string; to_time: string; valid_from?: string; valid_to?: string }): string {
  const on = WEEKDAYS.filter((_, i) => w.days & (1 << i));
  let days = on.length === 7 ? 'Every day' : on.join(', ');
  if (w.days === 31) days = 'Mon–Fri';
  if (w.days === 96) days = 'Sat, Sun';
  const time = w.from_time ? ` ${w.from_time}–${w.to_time}` : '';
  const dates = w.valid_from || w.valid_to ? ` (${w.valid_from || '…'} to ${w.valid_to || '…'})` : '';
  return days + time + dates;
}

@Injectable({ providedIn: 'root' })
export class DealsApi {
  private readonly api = inject(ApiClient);

  list(): Observable<DealRow[]> {
    return this.api.get<{ items: DealRow[] }>('/inventory/deals').pipe(map((r) => r.items ?? []));
  }

  save(d: DealDraft): Observable<DealRow> {
    const body = dealBody(d);
    return d.item_id
      ? this.api.put<DealRow>(`/inventory/deals/${d.item_id}`, body, { silent: true })
      : this.api.post<DealRow>('/inventory/deals', body, { silent: true });
  }
}
