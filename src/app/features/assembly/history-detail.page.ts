import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ToastService } from '../../core/notify/toast.service';
import { LookupApi, Warehouse } from '../../shared/data/lookup.api';
import { MoneyPipe, QtyPipe } from '../../shared/pipes/format.pipes';
import { BadgeComponent, ButtonComponent, CardComponent, DialogComponent, ErrorStateComponent, FormFieldComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent, SkeletonComponent } from '../../shared/ui';
import { dateOnly } from '../../shared/util/dates';
import { dec } from '../../shared/util/decimal';
import { trimZeros } from '../../shared/util/doc-lines';
import { loadState, today } from '../../shared/util/load';
import { submitState } from '../../shared/util/submit';
import { LINKS } from '../reports/link-style';
import { MadeDoc, MakeApi, canCancelMade, hasId, madeLabel } from './make.api';

const ALLOC: Record<string, string> = { qty: 'by quantity', weight: 'by weight', sales_value: 'by sale value', manual: 'as entered' };

/** One transformation: what went in, what came out, what it cost and what it posted. */
@Component({
  selector: 'erp-make-history-detail-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MoneyPipe, QtyPipe, BadgeComponent, ButtonComponent, CardComponent, DialogComponent, ErrorStateComponent, FormFieldComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent, SkeletonComponent],
  template: `
    @if (doc.error(); as err) {
      <erp-page-header title="Production record" back="/make/history" backLabel="Production history" />
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (!doc.data()) {
      <erp-page-header title="Production record" back="/make/history" backLabel="Production history" />
      <erp-card><erp-skeleton [lines]="6" height="28px" /></erp-card>
    } @else {
      @let d = doc.data()!;
      <erp-page-header [title]="label(d.kind) + ' ' + d.doc_no" [subtitle]="subtitle()" back="/make/history" backLabel="Production history">
        <erp-badge header-badge [tone]="d.status === 'cancelled' ? 'neutral' : 'success'">{{ d.status === 'cancelled' ? 'Cancelled' : 'Posted' }}</erp-badge>
        @if (cancellable()) {
          <button erp-button variant="danger" type="button" (click)="ask()">Cancel</button>
        }
      </erp-page-header>
      <div class="doc-stack">
        @if (d.status === 'cancelled') {
          <div class="note note-warning"><strong>Cancelled{{ d.cancelled_at ? ' on ' + day(d.cancelled_at) : '' }}</strong> <span>{{ d.cancel_reason || 'No reason given.' }} The stock and the journal were put back.</span></div>
        }
        <div class="kpis">
          <div><b>{{ d.input_cost | money }}</b><span>Goods that went in</span></div>
          <div><b>{{ d.charge_cost | money }}</b><span>Labour and charges</span></div>
          <div><b>{{ d.output_cost | money }}</b><span>Cost of what came out</span></div>
          <div [class.warn]="lossy()"><b>{{ yield() }}</b><span>Yield</span></div>
        </div>
        <div class="doc-split">
          <div class="doc-stack">
            <erp-card title="Went in" [flush]="true">
              <div class="wide">
                <table class="erp-table">
                  <thead><tr><th>Item</th><th>Lot</th><th class="num">Qty</th><th class="num">Unit cost</th><th class="num">Cost</th></tr></thead>
                  <tbody>
                    @for (l of d.inputs ?? []; track l.line_no) {
                      <tr>
                        <td><a [routerLink]="['/items', l.item_id]">{{ l.item_name }}</a> <span class="muted">{{ l.item_code }}</span></td>
                        <td>@if (l.lot_no) {<a routerLink="/make/trace" [queryParams]="{ item_id: l.item_id, lot_id: l.lot_id }">{{ l.lot_no }}</a>}</td>
                        <td class="num">{{ l.entered_qty | qty }} {{ l.entered_uom }}</td>
                        <td class="num">{{ l.unit_cost | money: 4 }}</td>
                        <td class="num">{{ l.cost | money }}</td>
                      </tr>
                    } @empty {
                      <tr><td colspan="5" class="muted">{{ d.kind === 'work_order' ? 'The parts were issued to the work order by hand.' : 'Nothing was used.' }}</td></tr>
                    }
                  </tbody>
                </table>
              </div>
            </erp-card>
            <erp-card title="Came out" [flush]="true">
              <div class="wide">
                <table class="erp-table">
                  <thead><tr><th>Item</th><th>Lot</th><th class="num">Qty</th><th class="num">Unit cost</th><th class="num">Cost</th></tr></thead>
                  <tbody>
                    @for (l of d.outputs ?? []; track l.line_no) {
                      <tr>
                        <td>
                          @if (known(l.item_id)) {<a [routerLink]="['/items', l.item_id]">{{ l.item_name }}</a> <span class="muted">{{ l.item_code }}</span>} @else {Thrown away}
                          @if (l.is_waste) {<erp-badge tone="warning">Waste</erp-badge>}
                        </td>
                        <td>@if (l.lot_no) {<a routerLink="/make/trace" [queryParams]="{ item_id: l.item_id, lot_id: l.lot_id }">{{ l.lot_no }}</a>}</td>
                        <td class="num">{{ l.entered_qty | qty }} {{ l.entered_uom }}</td>
                        <td class="num">{{ l.is_waste ? '—' : (l.unit_cost | money: 4) }}</td>
                        <td class="num">{{ l.is_waste ? '—' : (l.cost | money) }}</td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            </erp-card>
          </div>
          <div class="doc-stack">
            <erp-card title="Details" [flush]="true">
              <ul class="rows">
                @for (f of facts(); track f[0]) {<li><span class="muted">{{ f[0] }}</span><b>{{ f[1] }}</b></li>}
              </ul>
            </erp-card>
            @if ((d.charges ?? []).length) {
              <erp-card title="Charges" [flush]="true">
                <ul class="rows">@for (c of d.charges ?? []; track $index) {<li><span>{{ c.description || c.type }}</span><b>{{ c.amount | money }}</b></li>}</ul>
              </erp-card>
            }
            @if (links().length) {
              <erp-card title="Linked records" [flush]="true">
                <ul class="rows">@for (l of links(); track l.route) {<li><a [routerLink]="l.route">{{ l.label }}</a></li>}</ul>
              </erp-card>
            }
          </div>
        </div>
      </div>
    }

    <erp-dialog title="Cancel this record?" [(visible)]="asking" width="480px">
      <div class="form">
        <p class="muted">What came out leaves stock again, what went in comes back at the same cost, and the journal is reversed. It works only while the goods made are still in stock.</p>
        <erp-problem-note [problem]="submit.problem()" />
        <erp-form-field label="Date" [required]="true"><erp-input type="date" [(value)]="date" ariaLabel="Cancel date" /></erp-form-field>
        <erp-form-field label="Reason" [required]="true"><erp-input [(value)]="reason" placeholder="e.g. Wrong quantity" ariaLabel="Reason" /></erp-form-field>
      </div>
      <div dialog-footer>
        <button erp-button type="button" (click)="asking.set(false)">Go back</button>
        <button erp-button variant="danger" type="button" [disabled]="!date() || !reason().trim()" [loading]="submit.saving()" (click)="cancel()">Cancel the record</button>
      </div>
    </erp-dialog>
  `,
  styles: [LINKS, `
    .wide { overflow-x: auto; }
    td { white-space: nowrap; }
    .rows b { font-weight: 500; text-align: end; }
    .form { display: grid; gap: var(--sp-3); }
    .form p { margin: 0; }
  `],
})
export class MakeHistoryDetailPage {
  private readonly api = inject(MakeApi);
  private readonly auth = inject(AuthStore);
  private readonly toast = inject(ToastService);
  readonly id = input.required<string>();

  protected readonly doc = loadState<MadeDoc>();
  private readonly warehouses = loadState<Warehouse[]>([]);
  protected readonly label = madeLabel;
  protected readonly known = hasId;
  protected readonly day = dateOnly;
  protected readonly cancellable = computed(() => !!this.doc.data() && canCancelMade(this.doc.data()!) && this.auth.can('mfg.assembly.cancel'));
  protected readonly subtitle = computed(() => {
    const d = this.doc.data();
    return d ? `${trimZeros(d.qty)} × ${d.item_name || 'item'} · ${dateOnly(d.date)}` : '';
  });
  protected readonly yield = computed(() => {
    const y = dec(this.doc.data()?.yield_pct || '0');
    return y.gt(0) ? `${trimZeros(y.toFixed(2))}%` : '—';
  });
  protected readonly lossy = computed(() => {
    const y = dec(this.doc.data()?.yield_pct || '0');
    return y.gt(0) && y.lt(100);
  });
  protected readonly facts = computed<[string, string][]>(() => {
    const d = this.doc.data();
    if (!d) return [];
    const f: [string, string][] = [
      ['Date', dateOnly(d.date)],
      ['Warehouse', (this.warehouses.data() ?? []).find((w) => w.id === d.warehouse_id)?.name ?? '—'],
    ];
    if ((d.outputs ?? []).length > 1) f.push(['Cost shared', ALLOC[d.alloc_method] ?? d.alloc_method]);
    if (dec(d.loss_cost || '0').gt(0)) f.push(['Booked as a loss', trimZeros(d.loss_cost)]);
    if (d.notes) f.push(['Note', d.notes]);
    return f;
  });
  protected readonly links = computed(() => {
    const d = this.doc.data();
    if (!d) return [];
    const out: { label: string; route: string }[] = [];
    if (hasId(d.work_order_id)) out.push({ label: 'Work order', route: `/make/work-orders/${d.work_order_id}` });
    if (hasId(d.bom_id) && this.auth.can('mfg.bom.view')) out.push({ label: 'Recipe used', route: `/make/recipes/${d.bom_id}` });
    if (hasId(d.ref_transformation_id)) out.push({ label: 'The assembly it undoes', route: `/make/history/${d.ref_transformation_id}` });
    if (this.auth.can('acct.journal.view')) {
      if (hasId(d.journal_id)) out.push({ label: 'Journal', route: `/accounts/journals/${d.journal_id}` });
      if (hasId(d.reversal_journal_id)) out.push({ label: 'Reversal journal', route: `/accounts/journals/${d.reversal_journal_id}` });
    }
    return out;
  });

  protected readonly asking = signal(false);
  protected readonly date = signal(today());
  protected readonly reason = signal('');
  protected readonly submit = submitState();

  constructor() {
    this.warehouses.run(inject(LookupApi).warehouses());
    effect(() => {
      this.id();
      untracked(() => this.load());
    });
  }

  protected load(): void {
    this.doc.run(this.api.made(this.id()));
  }

  protected ask(): void {
    this.date.set(today());
    this.reason.set('');
    this.submit.reset();
    this.asking.set(true);
  }

  protected cancel(): void {
    const d = this.doc.data()!;
    this.submit.run(
      (key) => this.api.cancel(d.id, this.date(), this.reason().trim(), key),
      () => {
        this.asking.set(false);
        this.toast.success(`${d.doc_no} cancelled`, 'The stock is back as it was.');
        this.load();
      },
    );
  }
}
