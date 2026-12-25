import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { Observable, catchError, map, of } from 'rxjs';
import { ApiClient } from '../../core/http/api-client';
import { ItemRef, LookupApi, LotRef, PartyRef, itemLabel, partyLabel } from '../../shared/data/lookup.api';
import { AutocompleteComponent, ButtonComponent, InputComponent, SelectComponent, SelectOption } from '../../shared/ui';
import { statusLabel } from '../../shared/util/status';
import { ReportFilterSpec, ReportParams } from './reports.api';

/** Lists short enough to choose from, by what the catalog calls them. */
const LISTS: Record<string, string> = {
  warehouse: '/warehouses',
  category: '/inventory/categories',
  branch: '/branches',
  pos_terminal: '/pos/terminals',
  user: '/users',
  employee: '/hr/employees',
  department: '/hr/departments',
  payroll_run: '/payroll/runs',
  account: '/acct/accounts',
  sales_route: '/sales/routes',
  reason_code: '/inventory/reason-codes',
  wms_count: '/wms/counts',
};
const RANGE_LABELS: Record<string, string> = { last_7_days: 'Last 7 days', last_30_days: 'Last 30 days' };

interface Named {
  id: string;
  name?: string;
  full_name?: string;
  code?: string;
  doc_no?: string;
  period?: string;
}

/** The filters of one report, as its catalog entry describes them: the period first, the rarely used ones behind "More". */
@Component({
  selector: 'erp-report-filters',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AutocompleteComponent, ButtonComponent, InputComponent, SelectComponent],
  template: `
    @if (range(); as r) {
      <erp-select class="w-s" [options]="ranges()" [value]="params()['range'] || null" (valueChange)="set({ range: $event ?? '', from: '', to: '' })" [clearable]="true" [placeholder]="own() ? 'Own dates' : 'All dates'" [ariaLabel]="r.label" />
    }
    @if (hasDates()) {
      <erp-input class="w-d" type="date" [value]="params()['from'] || ''" (valueChange)="set({ from: $event, range: '' })" ariaLabel="From date" />
      <span class="to" aria-hidden="true">to</span>
      <erp-input class="w-d" type="date" [value]="params()['to'] || ''" (valueChange)="set({ to: $event, range: '' })" ariaLabel="To date" />
    }
    @for (f of shown(); track f.name) {
      @switch (f.type) {
        @case ('bool') {
          <label class="chk"><button type="button" class="sw" role="switch" [attr.aria-checked]="on(f)" [attr.aria-label]="f.label" (click)="flip(f)"><i></i></button> {{ f.label }}</label>
        }
        @case ('enum') {
          <erp-select class="w-s" [options]="enumOptions(f)" [value]="params()[f.name] || f.default || null" (valueChange)="put(f.name, $event)" [clearable]="!f.default" [placeholder]="f.label" [ariaLabel]="f.label" />
        }
        @case ('uuid') {
          @switch (f.lookup) {
            @case ('item') {
              <erp-autocomplete class="w-l" [search]="lookups.searchItems" [display]="itemLabel" [selected]="item()" (selectedChange)="pickItem(f, $event)" [placeholder]="f.required ? 'Choose an item' : 'Any item'" [ariaLabel]="f.label" />
            }
            @case ('lot') {
              <erp-autocomplete class="w-l" [search]="lookups.searchItems" [display]="itemLabel" [(selected)]="lotItem" placeholder="Item of the lot" ariaLabel="Item of the lot" />
              @if (lots().length) {
                <erp-select class="w-s" [options]="lots()" [value]="params()[f.name] || null" (valueChange)="put(f.name, $event)" [clearable]="true" placeholder="Choose the lot" [ariaLabel]="f.label" />
              }
            }
            @default {
              @if (f.lookup === 'customer' || f.lookup === 'vendor' || f.lookup === 'party') {
                <erp-autocomplete class="w-l" [search]="f.lookup === 'vendor' ? lookups.searchVendors : lookups.searchCustomers" [display]="partyLabel" [selected]="party()[f.name] || null" (selectedChange)="pickParty(f, $event)" [placeholder]="'Any ' + f.label.toLowerCase()" [ariaLabel]="f.label" />
              } @else if (lists()[f.lookup ?? '']?.length) {
                <erp-select class="w-m" [options]="lists()[f.lookup!]" [value]="params()[f.name] || null" (valueChange)="put(f.name, $event)" [clearable]="true" [placeholder]="f.required ? 'Choose: ' + f.label : 'Any ' + f.label.toLowerCase()" [ariaLabel]="f.label" />
              }
            }
          }
        }
        @default {
          @if (f.type === 'text' && seen()[f.name]?.length) {
            <erp-select class="w-s" [options]="seenOptions(f)" [value]="params()[f.name] || null" (valueChange)="put(f.name, $event)" [clearable]="true" [placeholder]="'Any ' + f.label.toLowerCase()" [ariaLabel]="f.label" />
          } @else {
          <label class="lbl">
            @if (f.type !== 'text') {
              <span>{{ f.label }}</span>
            }
            <erp-input [class]="f.type === 'int' ? 'w-n' : f.type === 'date' ? 'w-d' : 'w-s'" [type]="f.type === 'date' ? 'date' : 'text'" [value]="params()[f.name] || f.default || ''" (valueChange)="later(f.name, $event)" [placeholder]="f.name === 'q' ? 'Search' : f.label" [ariaLabel]="f.label" />
          </label>
          }
        }
      }
    }
    @if (extra().length) {
      <button erp-button size="sm" variant="ghost" type="button" [attr.aria-expanded]="all()" (click)="all.set(!all())">{{ all() ? 'Fewer filters' : 'More filters' }}</button>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      align-items: center;
      min-width: 0;
      flex: 1;
    }
    .w-s {
      width: 150px;
    }
    .w-d {
      width: 142px;
    }
    .w-m {
      width: 180px;
    }
    .w-l {
      width: 220px;
    }
    .w-n {
      width: 76px;
    }
    .to,
    .lbl span {
      font-size: 13px;
      color: var(--text-muted);
    }
    .lbl,
    .chk {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 13px;
    }
    @media (max-width: 560px) {
      :host {
        flex: 1 1 100%;
      }
      .w-s,
      .w-m,
      .w-l {
        width: 100%;
      }
      .w-d {
        flex: 1;
        min-width: 0;
      }
    }
  `,
})
export class ReportFiltersComponent {
  private readonly api = inject(ApiClient);
  protected readonly lookups = inject(LookupApi);
  protected readonly itemLabel = itemLabel;
  protected readonly partyLabel = partyLabel;

  readonly filters = input<ReportFilterSpec[]>([]);
  readonly params = input<ReportParams>({});
  /** Codes met in the rows, for filters that take one. */
  readonly seen = input<Record<string, string[]>>({});
  /** The filters that changed; an empty text clears one. */
  readonly changed = output<ReportParams>();

  protected readonly all = signal(false);
  protected readonly item = signal<ItemRef | null>(null);
  protected readonly party = signal<Record<string, PartyRef>>({});
  protected readonly lotItem = signal<ItemRef | null>(null);
  protected readonly lots = signal<SelectOption<string>[]>([]);
  protected readonly lists = signal<Record<string, SelectOption<string>[]>>({});
  private readonly asked = new Set<string>();

  protected readonly range = computed(() => this.filters().find((f) => f.name === 'range') ?? null);
  protected readonly ranges = computed(() => (this.range()?.options ?? []).map((v) => ({ value: v, label: RANGE_LABELS[v] ?? statusLabel(v) })));
  protected readonly hasDates = computed(() => this.filters().some((f) => f.name === 'from'));
  protected readonly own = computed(() => !!(this.params()['from'] || this.params()['to']));
  /** A filter whose list has no source here is left out; its value from a link still counts. */
  private readonly rest = computed(() => this.filters().filter((f) => !['range', 'from', 'to'].includes(f.name) && (f.type !== 'uuid' || ['item', 'lot', 'customer', 'vendor', 'party'].includes(f.lookup ?? '') || LISTS[f.lookup ?? ''])));
  private readonly firstOnes = computed(() => {
    const need = this.rest().filter((f) => f.required);
    return [...need, ...this.rest().filter((f) => !f.required).slice(0, Math.max(0, 3 - need.length))];
  });
  /** Behind "More", unless one of them is in use. */
  protected readonly extra = computed(() => this.rest().filter((f) => !this.firstOnes().includes(f)));
  protected readonly shown = computed(() => [...this.firstOnes(), ...this.extra().filter((f) => this.all() || this.params()[f.name])]);

  constructor() {
    effect(() => {
      for (const f of this.shown()) if (f.type === 'uuid' && LISTS[f.lookup ?? '']) untracked(() => this.loadList(f.lookup!));
    });
    // Names of what a link filters by.
    effect(() => {
      const p = this.params();
      const fs = this.filters();
      untracked(() => {
        for (const f of fs) {
          const id = p[f.name];
          if (f.lookup === 'item') {
            if (!id) this.item.set(null);
            else if (this.item()?.id !== id) this.lookups.item(id).subscribe({ next: (x) => this.item.set(x), error: () => undefined });
          } else if (f.lookup === 'customer' || f.lookup === 'vendor' || f.lookup === 'party') {
            if (!id) this.party.update(({ [f.name]: _, ...o }) => o);
            else if (this.party()[f.name]?.id !== id) this.lookups.party(id).subscribe({ next: (x) => this.party.update((o) => ({ ...o, [f.name]: x })), error: () => undefined });
          }
        }
      });
    });
    effect(() => {
      const it = this.lotItem();
      if (!it) return;
      this.lookups
        .itemLots(it.id)
        .pipe(catchError(() => of([] as LotRef[])))
        .subscribe((l) => this.lots.set(l.map((x) => ({ value: x.lot_id, label: x.lot_no }))));
    });
  }

  private loadList(name: string): void {
    if (this.asked.has(name)) return;
    this.asked.add(name);
    const rows: Observable<Named[]> = this.api.list<Named>(LISTS[name], { limit: 200 }, { silent: true }).pipe(map((p) => p.data));
    rows.pipe(catchError(() => of([] as Named[]))).subscribe((l) =>
      this.lists.update((o) => ({ ...o, [name]: l.map((x) => ({ value: x.id, label: name === 'account' ? `${x.code} ${x.name}` : (x.name ?? x.full_name ?? x.doc_no ?? x.code ?? '') })) })),
    );
  }

  protected on(f: ReportFilterSpec): boolean {
    return (this.params()[f.name] || f.default) === 'true';
  }

  protected put(name: string, v: string | null): void {
    this.set({ [name]: v ?? '' });
  }

  protected flip(f: ReportFilterSpec): void {
    this.put(f.name, this.on(f) ? (f.default === 'true' ? 'false' : '') : 'true');
  }

  protected enumOptions(f: ReportFilterSpec): SelectOption<string>[] {
    return (f.options ?? []).map((v) => ({ value: v, label: statusLabel(v) }));
  }

  protected seenOptions(f: ReportFilterSpec): SelectOption<string>[] {
    return this.seen()[f.name].map((v) => ({ value: v, label: statusLabel(v.split('.').pop()!) }));
  }

  protected pickItem(f: ReportFilterSpec, x: ItemRef | null): void {
    this.item.set(x);
    if ((x?.id ?? '') !== (this.params()[f.name] || '')) this.set({ [f.name]: x?.id ?? '' });
  }

  protected pickParty(f: ReportFilterSpec, x: PartyRef | null): void {
    this.party.update(({ [f.name]: _, ...o }) => (x ? { ...o, [f.name]: x } : o));
    if ((x?.id ?? '') !== (this.params()[f.name] || '')) this.set({ [f.name]: x?.id ?? '' });
  }

  protected set(change: ReportParams): void {
    this.changed.emit(change);
  }

  private timer: ReturnType<typeof setTimeout> | undefined;
  /** Typed filters wait for a pause. */
  protected later(name: string, v: string): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.set({ [name]: v }), 400);
  }
}
