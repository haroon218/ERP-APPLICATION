import { ChangeDetectionStrategy, Component, effect, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ToastService } from '../../core/notify/toast.service';
import {
  ButtonComponent,
  CardComponent,
  DecimalInputComponent,
  FormFieldComponent,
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
import { CountRequest, CountRow, WmsApi, WmsWarehouse } from './wms.api';

export interface CountForm {
  warehouseId: string;
  kind: 'cycle' | 'full';
  scheduled: string;
  blind: boolean;
  freeze: boolean;
  tolerancePct: string;
  abcClass: string;
  notes: string;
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
    notes: opt(f.notes),
  };
}

/** Stock counts: cycle counts and full stock takes. */
@Component({
  selector: 'erp-wms-counts-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonComponent, CardComponent, DecimalInputComponent, FormFieldComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent, SelectComponent, DataGridComponent],
  template: `
    <erp-page-header title="Stock counts" subtitle="Count what is on the shelves and post the difference">
      <erp-select [options]="wh.options()" [value]="wh.id()" (valueChange)="wh.choose($event)" ariaLabel="Warehouse" placeholder="Warehouse" />
    </erp-page-header>
    <div class="doc-stack">
      @if (canCreate) {
        <erp-card title="New count">
          <erp-problem-note [problem]="submit.problem()" />
          <div class="doc-head">
            <erp-form-field label="Kind">
              <erp-select [options]="kinds" [(value)]="kind" ariaLabel="Kind" />
            </erp-form-field>
            @if (kind() === 'cycle') {
              <erp-form-field label="Items" hint="Count the most valuable items more often.">
                <erp-select [options]="classes" [(value)]="abcClass" ariaLabel="Items to count" />
              </erp-form-field>
            }
            <erp-form-field label="Count on">
              <erp-input type="date" [(value)]="scheduled" ariaLabel="Count on" />
            </erp-form-field>
            <erp-form-field label="Recount above %" hint="A difference above this must be counted again.">
              <erp-decimal-input [(value)]="tolerance" [precision]="2" ariaLabel="Recount tolerance" />
            </erp-form-field>
            <erp-form-field label="Notes">
              <erp-input [(value)]="notes" ariaLabel="Notes" />
            </erp-form-field>
            <erp-form-field label="Options">
              <label class="chk"><input type="checkbox" [checked]="blind()" (change)="blind.set($any($event.target).checked)" /> Blind (counters do not see the system quantity)</label>
              @if (canFreeze) {
                <label class="chk"><input type="checkbox" [checked]="freeze()" (change)="freeze.set($any($event.target).checked)" /> Freeze the bins while counting</label>
              }
            </erp-form-field>
          </div>
          <button erp-button variant="primary" type="button" [disabled]="!wh.id()" [loading]="submit.saving()" (click)="create()">Create count</button>
        </erp-card>
      }
      <erp-card title="Counts" [flush]="true">
        <div class="bar">
          <erp-select [options]="statuses" [(value)]="status" ariaLabel="Status" />
        </div>
        <erp-data-grid
          [columns]="columns"
          [rows]="list.rows()"
          [loading]="list.loading()"
          [error]="list.error()"
          [hasMore]="list.hasMore()"
          emptyTitle="No counts"
          emptyMessage="Create a cycle count or a full stock take."
          (loadMore)="list.more()"
          (retry)="list.reload()"
          (rowClick)="open($event)"
        />
      </erp-card>
    </div>
  `,
  styles: `
    .bar {
      padding: var(--sp-3);
      max-width: 260px;
    }
    .chk {
      display: flex;
      gap: var(--sp-2);
      align-items: center;
      font-size: 13px;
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
  protected readonly kinds: { value: 'cycle' | 'full'; label: string }[] = [
    { value: 'cycle', label: 'Cycle count (part of the stock)' },
    { value: 'full', label: 'Full stock take' },
  ];
  protected readonly classes = [
    { value: '', label: 'All items' },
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
  protected readonly abcClass = signal<string | null>('');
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
    { field: 'kind', header: 'Kind', format: (r) => (r.kind === 'full' ? 'Full stock take' : 'Cycle count') },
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
  }

  protected create(): void {
    const wh = this.wh.id();
    if (!wh) return;
    const body = countBody({
      warehouseId: wh,
      kind: this.kind() ?? 'cycle',
      scheduled: this.scheduled(),
      blind: this.blind(),
      freeze: this.freeze(),
      tolerancePct: this.tolerance(),
      abcClass: this.abcClass() ?? '',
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
