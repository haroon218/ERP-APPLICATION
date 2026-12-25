import { ChangeDetectionStrategy, Component, computed, effect, inject, input, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { DayPipe, MoneyPipe, QtyPipe } from '../../shared/pipes/format.pipes';
import { BadgeComponent, CardComponent } from '../../shared/ui';
import { dec, formatMoney } from '../../shared/util/decimal';
import { trimZeros } from '../../shared/util/doc-lines';
import { loadState } from '../../shared/util/load';
import { LINKS } from '../reports/link-style';
import { TransformResult } from './assembly.api';
import { MadeKind, MadeSummary, MakeApi, madeLabel } from './make.api';

/** What was just saved: its number, its cost and the way to the record. */
@Component({
  selector: 'erp-made-note',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink],
  template: `
    @let r = result();
    <div class="note note-success" role="status" data-made>
      <strong>{{ title() }} {{ r.doc_no }} saved</strong>
      <span>{{ text() }}</span>
      @if (canOpen) {
        <a [routerLink]="['/make/history', r.id]">Open the record</a>
      }
    </div>
  `,
  styles: `
    .note { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 14px; background: var(--success-bg); border-color: color-mix(in srgb, var(--success) 35%, transparent); color: var(--text); }
    a { margin-inline-start: auto; color: var(--brand-500); font-weight: 550; text-decoration: none; }
  `,
})
export class MadeNoteComponent {
  readonly title = input('');
  readonly result = input.required<TransformResult>();
  protected readonly canOpen = inject(AuthStore).can('mfg.assembly.view');
  protected readonly text = computed(() => {
    const r = this.result();
    const good = r.outputs.filter((o) => !o.is_waste);
    const parts = [`Cost ${formatMoney(r.output_cost)}`];
    if (good.length === 1) parts.push(`${formatMoney(good[0].unit_cost)} each`);
    if (dec(r.yield_pct || '0').gt(0) && !dec(r.yield_pct).eq(100)) parts.push(`yield ${trimZeros(dec(r.yield_pct).toFixed(2))}%`);
    if (dec(r.loss_cost || '0').gt(0)) parts.push(`loss ${formatMoney(r.loss_cost)}`);
    return parts.join(' · ');
  });
}

/** The last few documents of the same kind, under a making form. Reads again when `after` changes. */
@Component({
  selector: 'erp-recent-made',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, DayPipe, MoneyPipe, QtyPipe, BadgeComponent, CardComponent],
  template: `
    @if (can && rows().length) {
      <erp-card [title]="kind() === 'disassemble' ? 'Last taken apart' : 'Last made'" [flush]="true">
        <a card-actions class="lnk" routerLink="/make/history" [queryParams]="{ kind: kind() }">All</a>
        <div class="wide">
          <table class="erp-table">
            <thead><tr><th>No.</th><th>Date</th><th>Item</th><th class="num">Qty</th><th class="num">Cost</th><th></th></tr></thead>
            <tbody>
              @for (m of rows(); track m.id) {
                <tr>
                  <td><a [routerLink]="['/make/history', m.id]">{{ m.doc_no }}</a></td>
                  <td>{{ m.date | day }}</td>
                  <td>{{ m.item_name || label(m.kind) }}</td>
                  <td class="num">{{ m.qty | qty }}</td>
                  <td class="num">{{ m.output_cost | money }}</td>
                  <td>@if (m.status === 'cancelled') {<erp-badge tone="neutral">Cancelled</erp-badge>}</td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      </erp-card>
    }
  `,
  styles: [LINKS, `.wide { overflow-x: auto; } td { white-space: nowrap; }`],
})
export class RecentMadeComponent {
  private readonly api = inject(MakeApi);
  protected readonly can = inject(AuthStore).can('mfg.assembly.view');
  readonly kind = input.required<MadeKind>();
  readonly after = input<unknown>(null);
  private readonly state = loadState<MadeSummary[]>();
  protected readonly rows = computed(() => this.state.data() ?? []);
  protected readonly label = madeLabel;

  constructor() {
    effect(() => {
      const kind = this.kind();
      this.after();
      if (this.can) untracked(() => this.state.run(this.api.history({ kind }, null, 5).pipe(map((p) => p.data))));
    });
  }
}
