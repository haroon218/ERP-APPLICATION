import { ChangeDetectionStrategy, Component, computed, effect, inject, linkedSignal, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ToastService } from '../../core/notify/toast.service';
import { ItemRef, LookupApi, itemDetail, itemLabel } from '../../shared/data/lookup.api';
import { DayPipe } from '../../shared/pipes/format.pipes';
import {
  AutocompleteComponent,
  BadgeComponent,
  ButtonComponent,
  CardComponent,
  DecimalInputComponent,
  DialogComponent,
  FormFieldComponent,
  IconComponent,
  InputComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SelectComponent,
} from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { opt } from '../../shared/util/body';
import { rfc3339 } from '../../shared/util/dates';
import { listState, today } from '../../shared/util/load';
import { statusLabel, statusTone } from '../../shared/util/status';
import { submitState } from '../../shared/util/submit';
import { Bin, CountRequest, CountRow, DueCount, WmsApi, WmsWarehouse } from './wms.api';

export interface CountForm {
  warehouseId: string;
  kind: 'cycle' | 'full';
  scheduled: string;
  blind: boolean;
  freeze: boolean;
  tolerancePct: string;
  abcClass: string;
  notes: string;
  /** A cycle count of these bins only. */
  binIds?: string[];
  /** A cycle count of these items only. */
  itemIds?: string[];
}

/** POST /counts body. A cycle count covers one ABC class (or all stock when none is chosen). */
export function countBody(f: CountForm): CountRequest {
  return {
    warehouse_id: f.warehouseId,
    kind: f.kind,
    scheduled_date: rfc3339(f.scheduled) || undefined,
    blind: f.blind || undefined,
    freeze: f.freeze || undefined,
    tolerance_pct: f.tolerancePct !== '' ? f.tolerancePct : undefined,
    abc_class: f.kind === 'cycle' && f.abcClass ? f.abcClass : undefined,
    bin_ids: f.kind === 'cycle' && f.binIds?.length ? f.binIds : undefined,
    item_ids: f.kind === 'cycle' && f.itemIds?.length ? f.itemIds : undefined,
    notes: opt(f.notes),
  };
}

type Scope = 'all' | 'class' | 'bins' | 'items';

/** Stock counts: what is due, every count of the warehouse, and planning a new one. */
@Component({
  selector: 'erp-wms-counts-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AutocompleteComponent,
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    DayPipe,
    DecimalInputComponent,
    DialogComponent,
    FormFieldComponent,
    IconComponent,
    InputComponent,
    PageHeaderComponent,
    ProblemNoteComponent,
    RouterLink,
    SelectComponent,
    DataGridComponent,
  ],
  template: `
    <erp-page-header title="Stock counts" subtitle="Count what is on the shelves and post the difference">
      <erp-select [options]="wh.options()" [value]="wh.id()" (valueChange)="wh.choose($event)" ariaLabel="Warehouse" placeholder="Warehouse" />
      @if (canFreeze) {<a erp-button routerLink="/warehouse/locations">Freeze bins</a>}
      @if (canCreate) {<button erp-button variant="primary" type="button" data-new-count [disabled]="!wh.id()" (click)="openNew()"><erp-icon name="plus" [size]="16" />New count</button>}
    </erp-page-header>
    <div class="doc-stack">
      @if (due().length) {
        <erp-card [title]="'Due now (' + due().length + ')'" [flush]="true">
          <ul class="rows pairs" data-due>
            @for (c of due(); track c.id) {
              <li>
                <a [routerLink]="['/warehouse/counts', c.id]" [queryParams]="{ doc_no: c.doc_no, status: c.status }"><b>{{ c.doc_no }}</b>&ngsp;{{ kindText(c.kind) }}</a>
                <span class="end"><span class="muted">{{ c.scheduled_date | day }}</span> <erp-badge [tone]="tone(c.status)">{{ statusText(c.status) }}</erp-badge></span>
              </li>
            }
          </ul>
        </erp-card>
      }
      <erp-card [flush]="true">
        <div class="toolbar"><erp-select class="filter" [options]="statuses" [(value)]="status" ariaLabel="Status" /></div>
        <erp-data-grid
          [columns]="columns"
          [rows]="list.rows()"
          [loading]="list.loading()"
          [error]="list.error()"
          [hasMore]="list.hasMore()"
          [emptyTitle]="status() ? 'No counts with this status' : 'No counts yet'"
          emptyMessage="Count a part of the stock often, or all of it once a year."
          (loadMore)="list.more()"
          (retry)="list.reload()"
          (rowClick)="open($event)"
        />
      </erp-card>
    </div>

    <erp-dialog [side]="true" width="480px" title="New count" [(visible)]="newOpen">
      <div class="doc-stack">
        <erp-problem-note [problem]="submit.problem()" />
        <erp-form-field label="Kind"><erp-select [options]="kinds" [(value)]="kind" ariaLabel="Kind" /></erp-form-field>
        @if (kind() === 'cycle') {
          <erp-form-field label="Count"><erp-select [options]="scopes" [(value)]="scope" ariaLabel="What to count" /></erp-form-field>
          @if (scope() === 'class') {
            <erp-form-field label="Items" hint="Count the most valuable items more often"><erp-select [options]="classes" [(value)]="abcClass" ariaLabel="Items to count" /></erp-form-field>
          }
          @if (scope() === 'bins') {
            <erp-form-field label="Add a bin" [error]="submit.errors()['bin_ids']"><erp-select [options]="binOptions()" [value]="null" (valueChange)="addBin($event)" placeholder="Choose a bin" ariaLabel="Add a bin" /></erp-form-field>
          }
          @if (scope() === 'items') {
            <erp-form-field label="Add an item" [error]="submit.errors()['item_ids']">
              <erp-autocomplete [search]="lookups.searchItems" [display]="itemLabel" [detail]="itemDetail" [selected]="null" (selectedChange)="addItem($event)" placeholder="Type an item" ariaLabel="Add an item" />
            </erp-form-field>
          }
          @if (picked().length) {
            <ul class="rows pairs">
              @for (p of picked(); track p.id) {<li><span>{{ p.name }}</span><button erp-button size="sm" variant="ghost" type="button" (click)="drop(p.id)" [attr.aria-label]="'Remove ' + p.name"><erp-icon name="x" [size]="14" /></button></li>}
            </ul>
          }
        }
        <erp-form-field label="Count on"><erp-input type="date" [(value)]="scheduled" ariaLabel="Count on" /></erp-form-field>
        <erp-form-field label="Count again above (%)" hint="A bigger difference must be counted a second time"><erp-decimal-input [(value)]="tolerance" [precision]="2" ariaLabel="Recount tolerance" /></erp-form-field>
        <erp-form-field label="Note"><erp-input [(value)]="notes" ariaLabel="Note" /></erp-form-field>
        <label class="chk"><input type="checkbox" [checked]="blind()" (change)="blind.set($any($event.target).checked)" /> Blind: counters do not see what the system has</label>
        @if (canFreeze) {<label class="chk"><input type="checkbox" [checked]="freeze()" (change)="freeze.set($any($event.target).checked)" /> Freeze the bins: nothing moves in or out while counting</label>}
      </div>
      <div dialog-footer>
        <button erp-button type="button" (click)="newOpen.set(false)">Cancel</button>
        <button erp-button variant="primary" type="button" data-save-count [loading]="submit.saving()" (click)="create()">Create count</button>
      </div>
    </erp-dialog>
  `,
  styles: `
    .pad {
      margin: 0;
      padding: 0 var(--sp-4);
    }
    .end {
      display: inline-flex;
      gap: var(--sp-3);
      align-items: center;
    }
    .chk {
      display: flex;
      gap: var(--sp-2);
      align-items: center;
      min-height: 36px;
    }
  `,
})
export class WmsCountsPage {
  private readonly api = inject(WmsApi);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);
  protected readonly wh = inject(WmsWarehouse);

  protected readonly canCreate = this.auth.can('wms.count.create');
  protected readonly canFreeze = this.auth.can('wms.count.freeze');
  protected readonly lookups = inject(LookupApi);
  protected readonly itemLabel = itemLabel;
  protected readonly itemDetail = itemDetail;
  protected readonly tone = statusTone;
  protected readonly statusText = statusLabel;
  protected readonly due = signal<DueCount[]>([]);
  protected readonly newOpen = signal(false);
  protected readonly scope = signal<Scope | null>('all');
  protected readonly scopes: { value: Scope; label: string }[] = [
    { value: 'all', label: 'Everything in stock' },
    { value: 'class', label: 'Items by value (A, B, C)' },
    { value: 'bins', label: 'Some bins' },
    { value: 'items', label: 'Some items' },
  ];
  private readonly bins = signal<Bin[]>([]);
  protected readonly picked = linkedSignal<Scope | null, { id: string; name: string }[]>({ source: this.scope, computation: () => [] });
  protected readonly binOptions = computed(() => this.bins().filter((b) => b.level === 'bin' && !this.picked().some((p) => p.id === b.id)).map((b) => ({ value: b.id, label: b.code })));
  protected readonly kinds: { value: 'cycle' | 'full'; label: string }[] = [
    { value: 'cycle', label: 'Cycle count (part of the stock)' },
    { value: 'full', label: 'Full stock take' },
  ];
  protected readonly classes = [
    { value: 'A', label: 'A items (highest value)' },
    { value: 'B', label: 'B items' },
    { value: 'C', label: 'C items' },
  ];
  protected readonly statuses = [
    { value: '', label: 'All counts' },
    { value: 'draft', label: 'Draft' },
    { value: 'counting', label: 'Counting' },
    { value: 'review', label: 'To review' },
    { value: 'posted', label: 'Posted' },
    { value: 'cancelled', label: 'Cancelled' },
  ];

  protected readonly kind = signal<'cycle' | 'full' | null>('cycle');
  protected readonly abcClass = signal<string | null>('A');
  protected readonly scheduled = signal(today());
  protected readonly tolerance = signal('');
  protected readonly notes = signal('');
  protected readonly blind = signal(true);
  protected readonly freeze = signal(false);
  protected readonly submit = submitState();

  protected readonly status = signal<string | null>('');
  protected readonly list = listState<CountRow>((cursor) => this.api.counts(this.wh.id(), this.status(), cursor));
  protected readonly columns: GridColumn<CountRow>[] = [
    { field: 'doc_no', header: 'Count', width: '140px' },
    { field: 'doc_date', header: 'Date', type: 'date', width: '110px' },
    { field: 'scheduled_date', header: 'Count on', type: 'date', width: '110px' },
    { field: 'kind', header: 'Kind', format: (r) => this.kindText(r.kind) },
    { field: 'lines', header: 'Lines', width: '90px' },
    { field: 'frozen', header: 'Bins', format: (r) => (r.frozen ? 'Frozen' : ''), width: '90px' },
    { field: 'status', header: 'Status', type: 'badge', format: (r) => statusLabel(r.status), tone: (r) => statusTone(r.status) },
  ];

  constructor() {
    this.wh.load();
    effect(() => {
      this.wh.id();
      this.status();
      this.list.reload();
    });
    effect(() => {
      const id = this.wh.id();
      if (!id) return;
      this.api.dueCounts(today()).subscribe({ next: (d) => this.due.set(d), error: () => undefined });
      if (this.canCreate) this.api.bins(id).subscribe({ next: (b) => this.bins.set(b), error: () => this.bins.set([]) });
    });
  }

  protected kindText(kind: string): string {
    return kind === 'full' ? 'Full stock take' : 'Cycle count';
  }

  protected openNew(): void {
    this.submit.reset();
    this.kind.set('cycle');
    this.scope.set('all');
    this.scheduled.set(today());
    this.notes.set('');
    this.newOpen.set(true);
  }

  protected addBin(id: string | null): void {
    const bin = this.bins().find((b) => b.id === id);
    if (bin) this.picked.update((l) => [...l, { id: bin.id, name: bin.code }]);
  }

  protected addItem(item: ItemRef | null): void {
    if (item && !this.picked().some((p) => p.id === item.id)) this.picked.update((l) => [...l, { id: item.id, name: item.name }]);
  }

  protected drop(id: string): void {
    this.picked.update((l) => l.filter((p) => p.id !== id));
  }

  protected create(): void {
    const wh = this.wh.id();
    if (!wh) return;
    const scope = this.kind() === 'cycle' ? this.scope() : 'all';
    const ids = this.picked().map((p) => p.id);
    const errors: Record<string, string> = {};
    if (scope === 'bins' && !ids.length) errors['bin_ids'] = 'Add the bins to count.';
    if (scope === 'items' && !ids.length) errors['item_ids'] = 'Add the items to count.';
    if (!this.submit.check(errors)) return;
    const body = countBody({
      warehouseId: wh,
      kind: this.kind() ?? 'cycle',
      scheduled: this.scheduled(),
      blind: this.blind(),
      freeze: this.freeze(),
      tolerancePct: this.tolerance(),
      abcClass: scope === 'class' ? (this.abcClass() ?? '') : '',
      binIds: scope === 'bins' ? ids : undefined,
      itemIds: scope === 'items' ? ids : undefined,
      notes: this.notes(),
    });
    this.submit.run(
      (key) => this.api.createCount(body, key),
      (c) => {
        this.toast.success(`Count ${c.doc_no} created`, `${c.lines} line(s) to count.`);
        void this.router.navigate(['/warehouse/counts', c.id], { queryParams: { doc_no: c.doc_no, status: c.status } });
      },
    );
  }

  protected open(c: CountRow): void {
    void this.router.navigate(['/warehouse/counts', c.id], { queryParams: { doc_no: c.doc_no, status: c.status } });
  }
}
