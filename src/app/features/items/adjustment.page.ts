import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { catchError, forkJoin, of } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { ToastService } from '../../core/notify/toast.service';
import { ItemRef, LookupApi, LotRef } from '../../shared/data/lookup.api';
import { DayPipe } from '../../shared/pipes/format.pipes';
import { BadgeComponent, ButtonComponent, CardComponent, DialogComponent, ErrorStateComponent, FormFieldComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent, SkeletonComponent } from '../../shared/ui';
import { HIDDEN, dec, formatMoney, formatQty } from '../../shared/util/decimal';
import { hasId } from '../../shared/util/ids';
import { loadState } from '../../shared/util/load';
import { submitState } from '../../shared/util/submit';
import { ADJUSTMENT_KIND, ADJUSTMENT_STATUS, Adjustment, ReasonCode, WriteOffApi } from './write-off.api';

type Action = 'post' | 'approve' | 'cancel';

/** What may be done with an adjustment in its present state. */
export function adjustmentActions(status: Adjustment['status'], can: { post: boolean; approve: boolean; cancel: boolean }): Action[] {
  const out: Action[] = [];
  if (status === 'draft' && can.post) out.push('post');
  if (status === 'submitted' && can.approve) out.push('approve');
  if (status !== 'cancelled' && can.cancel) out.push('cancel');
  return out;
}

const ASK: Record<Action, { title: string; text: string; go: string; done: string }> = {
  post: { title: 'Post this draft?', text: 'Stock changes now and its value is booked.', go: 'Post', done: 'posted' },
  approve: { title: 'Approve this adjustment?', text: 'Stock changes now and its value is booked.', go: 'Approve and post', done: 'approved' },
  cancel: { title: 'Cancel this adjustment?', text: 'If it was posted, its stock and value are put back.', go: 'Cancel adjustment', done: 'cancelled' },
};

/** Stock → Adjustments → one document: its lines, and post, approve or cancel. */
@Component({
  selector: 'erp-adjustment-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, DayPipe, BadgeComponent, ButtonComponent, CardComponent, DialogComponent, ErrorStateComponent, FormFieldComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent, SkeletonComponent],
  template: `
    <erp-page-header [title]="doc.data()?.doc_no ?? 'Adjustment'" [subtitle]="kindText()" back="/inventory/adjustments" backLabel="Stock adjustments">
      @if (doc.data(); as d) {<erp-badge header-badge [tone]="state[d.status].tone">{{ state[d.status].label }}</erp-badge>}
      @if (actions().includes('cancel')) {<button erp-button variant="danger" type="button" data-act-cancel (click)="ask('cancel')">Cancel</button>}
      @if (actions().includes('post')) {<button erp-button variant="primary" type="button" data-act-post (click)="ask('post')">Post</button>}
      @if (actions().includes('approve')) {<button erp-button variant="primary" type="button" data-act-approve (click)="ask('approve')">Approve</button>}
    </erp-page-header>
    @if (doc.error(); as e) {
      <erp-error-state [problem]="e" (retry)="load()" />
    } @else if (doc.data(); as d) {
      <div class="kpis">
        <div><b>{{ money(d.total_value) }}</b><span>Value</span></div>
        <div><b>{{ (d.lines ?? []).length }}</b><span>Lines</span></div>
        <div><b>{{ d.doc_date | day }}</b><span>Date</span></div>
        <div><b>{{ warehouse() }}</b><span>Warehouse</span></div>
      </div>
      <div class="doc-stack">
        @if (d.notes) {<div class="note note-info">{{ d.notes }}</div>}
        <erp-card title="Items" [flush]="true">
          <div class="scroll">
            <table class="erp-table" data-adjustment-lines>
              <thead><tr><th>Item</th><th>Batch</th><th>Reason</th><th class="num">Change</th><th class="num">Value</th></tr></thead>
              <tbody>
                @for (l of d.lines ?? []; track l.id) {
                  <tr>
                    <td><a [routerLink]="['/items', l.item_id]">{{ items()[l.item_id]?.name ?? '…' }}</a>&ngsp;<span class="muted">{{ items()[l.item_id]?.code }}</span></td>
                    <td>{{ lots()[l.lot_id] }}</td>
                    <td>{{ reason(l.reason_code_id ?? d.reason_code_id) }}@if (l.note) { · {{ l.note }}}</td>
                    <td class="num" [class.out]="minus(l.qty_delta)">{{ minus(l.qty_delta) ? '' : '+' }}{{ qty(l.qty_delta, l.item_id) }}</td>
                    <td class="num">{{ money(l.value) }}</td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        </erp-card>
      </div>
    } @else {
      <erp-card><erp-skeleton [lines]="6" height="28px" /></erp-card>
    }
    <erp-dialog [title]="asked() ? text[asked()!].title : ''" [(visible)]="open">
      @if (asked(); as a) {
        <erp-problem-note [problem]="submit.problem()" />
        <p>{{ text[a].text }}</p>
        <erp-form-field label="Reason" [error]="submit.errors()['reason']"><erp-input [(value)]="why" ariaLabel="Reason" /></erp-form-field>
      }
      <div dialog-footer>
        <button erp-button type="button" (click)="open.set(false)">Go back</button>
        <button erp-button [variant]="asked() === 'cancel' ? 'danger' : 'primary'" type="button" data-confirm [loading]="submit.saving()" (click)="act()">{{ asked() ? text[asked()!].go : '' }}</button>
      </div>
    </erp-dialog>
  `,
  styles: `
    .scroll {
      overflow-x: auto;
    }
    .out {
      color: var(--danger);
    }
  `,
})
export class AdjustmentPage {
  private readonly api = inject(WriteOffApi);
  private readonly lookups = inject(LookupApi);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);
  readonly id = input.required<string>();

  protected readonly state = ADJUSTMENT_STATUS;
  protected readonly text = ASK;
  protected readonly doc = loadState<Adjustment>();
  protected readonly items = signal<Record<string, ItemRef>>({});
  protected readonly lots = signal<Record<string, string>>({});
  private readonly warehouses = toSignal(this.lookups.warehouses().pipe(catchError(() => of([]))), { initialValue: [] });
  private readonly reasons = toSignal(this.api.reasons().pipe(catchError(() => of([] as ReasonCode[]))), { initialValue: [] as ReasonCode[] });
  protected readonly warehouse = computed(() => this.warehouses().find((w) => w.id === this.doc.data()?.warehouse_id)?.name ?? '');
  protected readonly kindText = computed(() => {
    const d = this.doc.data();
    return d ? [ADJUSTMENT_KIND[d.kind], this.reason(d.reason_code_id)].filter(Boolean).join(' · ') : '';
  });
  protected readonly actions = computed(() => {
    const can = (p: string) => this.auth.can(`inventory.adjustment.${p}`);
    return this.doc.data() ? adjustmentActions(this.doc.data()!.status, { post: can('post'), approve: can('approve'), cancel: can('cancel') }) : [];
  });
  private readonly seeCost = this.auth.can('inventory.cost.view');

  protected readonly asked = signal<Action | null>(null);
  protected readonly open = signal(false);
  protected readonly why = signal('');
  protected readonly submit = submitState();

  constructor() {
    effect(() => {
      this.id();
      untracked(() => this.load());
    });
  }

  protected load(): void {
    this.doc.run(this.api.get(this.id()), (d) => {
      const ids = [...new Set((d.lines ?? []).map((l) => l.item_id))].filter((i) => !this.items()[i]);
      if (ids.length) {
        forkJoin(ids.map((i) => this.lookups.item(i).pipe(catchError(() => of(null))))).subscribe((list) =>
          this.items.update((m) => ({ ...m, ...Object.fromEntries(list.filter((x): x is ItemRef => !!x).map((x) => [x.id, x])) })),
        );
      }
      const lotted = [...new Set((d.lines ?? []).filter((l) => hasId(l.lot_id)).map((l) => l.item_id))];
      if (lotted.length) {
        forkJoin(lotted.map((i) => this.lookups.itemLots(i).pipe(catchError(() => of([] as LotRef[]))))).subscribe((all) => this.lots.set(Object.fromEntries(all.flat().map((l) => [l.lot_id, l.lot_no]))));
      }
    });
  }

  protected reason(id: string | null): string {
    return this.reasons().find((r) => r.id === id)?.name ?? '';
  }
  protected money(v: string): string {
    return this.seeCost ? formatMoney(v) : HIDDEN;
  }
  protected minus(v: string): boolean {
    return dec(v).lt(0);
  }
  protected qty(v: string, item: string): string {
    return formatQty(v, 3, this.items()[item]?.base_uom_code ?? '');
  }

  protected ask(a: Action): void {
    this.asked.set(a);
    this.why.set('');
    this.submit.reset();
    this.open.set(true);
  }

  protected act(): void {
    const a = this.asked();
    if (!a) return;
    if (a === 'cancel' && !this.submit.check(this.why().trim() ? {} : { reason: 'Say why it is cancelled.' })) return;
    this.submit.run(
      (key) => this.api.act(this.id(), a, this.why().trim(), key),
      (d) => {
        this.open.set(false);
        if (d.status === 'submitted') this.toast.warning(`${d.doc_no} is waiting for approval`);
        else this.toast.success(`${d.doc_no} ${ASK[a].done}`);
        this.load();
      },
    );
  }
}
