import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { RouterLink } from '@angular/router';
import { dec } from '../../shared/util/decimal';
import { drillLink } from '../reports/report-links';
import { Tile, tileText } from './dashboard.api';

/** The figures of a role dashboard: each opens the report behind it. */
@Component({
  selector: 'erp-tile-grid',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, NgTemplateOutlet],
  template: `
    @for (t of shown(); track t.key) {
      <ng-template #body>
        <span class="lbl">{{ t.label }}</span>
        <b [class.alert]="t.hot">{{ t.text }}</b>
        <span class="sub">{{ t.note || ' ' }}</span>
      </ng-template>
      @if (t.link; as l) {
        <a [routerLink]="l.route" [queryParams]="l.query"><ng-container [ngTemplateOutlet]="body" /></a>
      } @else {
        <div><ng-container [ngTemplateOutlet]="body" /></div>
      }
    }
  `,
  styles: `
    :host {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(min(100%, 200px), 1fr));
      gap: 1px;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--r-lg);
      overflow: hidden;
    }
    a,
    div {
      display: grid;
      align-content: start;
      padding: 14px 18px 11px;
      outline: 1px solid var(--border);
      background: var(--surface);
      color: inherit;
      text-decoration: none;
    }
    a:hover {
      background: var(--brand-50);
    }
    b {
      font-size: 24px;
      line-height: 32px;
      font-weight: 600;
      letter-spacing: -0.02em;
      font-variant-numeric: tabular-nums;
    }
    b.alert {
      color: var(--danger);
    }
    .lbl {
      font-size: 13px;
      color: var(--text-muted);
    }
    .sub {
      font-size: 12.5px;
      color: var(--text-disabled);
    }
    @media (max-width: 480px) {
      :host {
        grid-template-columns: 1fr 1fr;
      }
      a,
      div {
        padding: 11px 14px 8px;
      }
      b {
        font-size: 20px;
      }
    }
  `,
})
export class TileGridComponent {
  readonly tiles = input.required<Tile[]>();
  protected readonly shown = computed(() =>
    this.tiles().map((t) => ({
      key: t.key,
      label: t.label,
      // A rate over nothing is not 0%.
      text: t.kind === 'pct' && /^0 /.test(t.note ?? '') ? '–' : tileText(t),
      hot: !!t.alert && !dec(t.value).eq(0),
      // A bare number is the money behind a count ("2 returns", 500).
      note: /^-?\d+(\.\d+)?$/.test(t.note ?? '') ? (dec(t.note!).eq(0) ? '' : tileText({ kind: 'money', value: t.note! })) : (t.note ?? ''),
      link: drillLink(t.drill),
    })),
  );
}
