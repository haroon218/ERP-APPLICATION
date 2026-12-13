import { Injectable, inject } from '@angular/core';
import { Observable, map, switchMap } from 'rxjs';
import { ApiClient } from '../../core/http/api-client';
import { ItemRef, toItemRef } from '../../shared/data/lookup.api';
import { dec } from '../../shared/util/decimal';
import { hasId } from '../../shared/util/ids';

/** inventory.ModifierGroup as the API returns it (R1, ADR-0038). */
export interface ChoiceGroup {
  id: string;
  name: string;
  min_choices: number;
  max_choices: number;
  is_active: boolean;
  options: {
    id: string;
    name: string;
    sort: number;
    price: string;
    item_id: string;
    item_name: string;
    qty: string;
    is_active: boolean;
  }[];
  item_ids: string[];
  item_names: string[];
}

/** One option row on the screen: a stock item it sells is optional (extra cheese takes cheese off the shelf). */
export interface OptionDraft {
  id: string;
  name: string;
  price: string;
  item: ItemRef | null;
  qty: string;
  is_active: boolean;
}

export interface GroupDraft {
  id: string;
  name: string;
  min: string;
  max: string;
  is_active: boolean;
  options: OptionDraft[];
  items: { id: string; name: string }[];
}

export const blankOption = (): OptionDraft => ({ id: '', name: '', price: '0', item: null, qty: '1', is_active: true });

export const blankGroup = (): GroupDraft => ({ id: '', name: '', min: '0', max: '1', is_active: true, options: [blankOption()], items: [] });

export function toDraft(g: ChoiceGroup): GroupDraft {
  return {
    id: g.id,
    name: g.name,
    min: String(g.min_choices),
    max: String(g.max_choices),
    is_active: g.is_active,
    options: g.options
      .filter((o) => o.is_active)
      .map((o) => ({
        id: o.id,
        name: o.name,
        price: o.price,
        item: hasId(o.item_id) ? toItemRef({ id: o.item_id, code: '', name: o.item_name }) : null,
        qty: o.qty,
        is_active: true,
      })),
    items: g.item_ids.map((id, i) => ({ id, name: g.item_names?.[i] ?? '' })),
  };
}

/** What is wrong with the group before it is sent, or null. */
export function draftProblem(d: GroupDraft): string | null {
  if (!d.name.trim()) return 'Give the group a name, for example Size or Toppings.';
  const min = Number(d.min);
  const max = Number(d.max);
  if (!Number.isInteger(min) || min < 0 || !Number.isInteger(max) || max < 0) return 'Pick at least and at most must be whole numbers.';
  const opts = d.options.filter((o) => o.name.trim());
  if (!opts.length) return 'Add at least one choice.';
  if (max > 0 && min > max) return 'Pick at least cannot be more than pick at most.';
  if (min > opts.length) return 'Pick at least is more than the choices there are.';
  const names = opts.map((o) => o.name.trim().toLowerCase());
  if (new Set(names).size !== names.length) return 'Two choices have the same name.';
  if (opts.some((o) => dec(o.price || '0').lt(0))) return 'A price cannot be below zero.';
  if (opts.some((o) => o.item && !dec(o.qty || '0').gt(0))) return 'A choice that uses stock needs a quantity above zero.';
  return null;
}

/** POST/PUT /inventory/modifier-groups body: empty rows are left out (and so switched off). */
export function groupBody(d: GroupDraft) {
  return {
    name: d.name.trim(),
    min_choices: Number(d.min),
    max_choices: Number(d.max),
    is_active: d.is_active,
    options: d.options
      .filter((o) => o.name.trim())
      .map((o) => ({
        ...(o.id ? { id: o.id } : {}),
        name: o.name.trim(),
        price: o.price || '0',
        ...(o.item ? { item_id: o.item.id, qty: o.qty || '1' } : { qty: '1' }),
        is_active: o.is_active,
      })),
  };
}

/** "Pick 1", "Pick 0 to 2", "Pick any": the rule in words. */
export function ruleText(min: number, max: number): string {
  if (max === 0) return min > 0 ? `Pick at least ${min}` : 'Pick any';
  if (min === max) return `Pick ${min}`;
  return `Pick ${min} to ${max}`;
}

@Injectable({ providedIn: 'root' })
export class MenuChoicesApi {
  private readonly api = inject(ApiClient);

  list(): Observable<ChoiceGroup[]> {
    return this.api.get<{ items: ChoiceGroup[] }>('/inventory/modifier-groups', { all: true }).pipe(map((r) => r.items ?? []));
  }

  /** Saves the group, then the items it is asked on. */
  save(d: GroupDraft): Observable<ChoiceGroup> {
    const body = groupBody(d);
    const saved$ = d.id
      ? this.api.put<ChoiceGroup>(`/inventory/modifier-groups/${d.id}`, body, { silent: true })
      : this.api.post<ChoiceGroup>('/inventory/modifier-groups', body, { silent: true });
    return saved$.pipe(
      switchMap((g) =>
        this.api.put(`/inventory/modifier-groups/${g.id}/items`, { item_ids: d.items.map((i) => i.id) }, { silent: true }).pipe(map(() => g)),
      ),
    );
  }
}
