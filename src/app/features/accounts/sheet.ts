import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { dec, formatMoney, formatQty } from '../../shared/util/decimal';
import { AppLink } from '../reports/report-links';
import { PrintDoc } from '../reports/print-table';
import { LINKS } from '../reports/link-style';

export interface SheetColumn {
  label: string;
  num?: boolean;
  /** Text of a number column that is not money, e.g. "12.5%". */
  plain?: boolean;
  width?: string;
}
export interface SheetRow {
  /** head: a section title; sub: a subtotal; total: the result of the statement. */
  kind: 'head' | 'line' | 'sub' | 'total';
  cells: (string | null)[];
  link?: AppLink | null;
  /** The small grey text after the first cell: the account's code. */
  note?: string;
  /** The numbers of this row are counts, not money. */
  count?: boolean;
}
/** A financial statement as rows and columns: the screen, the CSV file and the printout come from one place. */
export interface Sheet {
  label: string;
  columns: SheetColumn[];
  rows: SheetRow[];
}

/** Text of a cell: money with separators, nothing for zero movements and empty cells. */
export function cellText(col: SheetColumn, v: string | null, kind: SheetRow['kind'], count = false): string {
  if (v === null || v === '') return '';
  if (!col.num || col.plain) return v;
  if (count) return formatQty(v, 0);
  return kind === 'line' && dec(v).eq(0) ? '–' : formatMoney(v);
}

const q = (s: string): string => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

/** CSV of one or more sheets below each other; amounts as plain numbers. */
export function sheetCsv(sheets: Sheet[]): string {
  return sheets
    .map((s) => [s.columns.map((c) => q(c.label)).join(','), ...s.rows.map((r) => s.columns.map((_, i) => q(`${r.cells[i] ?? ''}${i === 0 && r.note ? ` (${r.note})` : ''}`)).join(','))].join('\r\n'))
    .join('\r\n\r\n');
}

export function sheetPrint(sheets: Sheet[], title: string, subtitle: string, company: string): PrintDoc {
  return {
    title,
    subtitle,
    company,
    columns: sheets[0]?.columns ?? [],
    rows: sheets.flatMap((s) => s.rows.map((r) => ({ cells: s.columns.map((c, i) => `${cellText(c, r.cells[i] ?? null, r.kind, r.count)}${i === 0 && r.note ? `  ${r.note}` : ''}`), strong: r.kind !== 'line' }))),
  };
}

/** Shows one sheet: section titles, account lines that open their ledger, subtotals and the result. */
@Component({
  selector: 'erp-sheet',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink],
  template: `
    <div class="scroll">
      <table class="erp-table" [attr.aria-label]="sheet().label">
        <thead>
          <tr>
            @for (c of sheet().columns; track $index) {
              <th [class.num]="c.num" [style.width]="c.width">{{ c.label }}</th>
            }
          </tr>
        </thead>
        <tbody>
          @for (r of sheet().rows; track $index) {
            <tr [class]="r.kind">
              @if (r.kind === 'head') {
                <th [attr.colspan]="sheet().columns.length">{{ r.cells[0] }}</th>
              } @else {
                @for (c of sheet().columns; track $index; let i = $index) {
                  <td [class.num]="c.num" [class.neg]="c.num && !c.plain && r.cells[i]?.startsWith('-')">
                    @if (i === 0) {
                      @if (r.link; as l) {
                        <a [routerLink]="l.route" [queryParams]="l.query">{{ r.cells[0] }}</a>
                      } @else {
                        {{ r.cells[0] }}
                      }
                      @if (r.note) {
                        <span class="muted code">{{ r.note }}</span>
                      }
                    } @else {
                      {{ text(c, r.cells[i] ?? null, r.kind, r.count) }}
                    }
                  </td>
                }
              }
            </tr>
          }
        </tbody>
      </table>
    </div>
  `,
  styles: [
    LINKS,
    `
    :host {
      display: block;
    }
    .scroll {
      overflow-x: auto;
    }
    .head th {
      padding-block-start: 18px;
      background: none;
      color: var(--text);
      font-size: 14px;
      font-weight: 600;
      text-align: start;
    }
    .line td:first-child {
      padding-inline-start: 28px;
    }
    .code {
      margin-inline-start: 6px;
      font-size: 12px;
    }
    .sub td {
      font-weight: 600;
    }
    .total td {
      border-block-start: 2px solid var(--border-strong);
      background: var(--surface-2);
      font-size: 15px;
      font-weight: 600;
    }
    .neg {
      color: var(--danger);
    }
    td.num {
      white-space: nowrap;
    }
    @media (max-width: 560px) {
      .line td:first-child {
        padding-inline-start: 14px;
      }
    }
  `,
  ],
})
export class SheetComponent {
  readonly sheet = input.required<Sheet>();
  protected readonly text = cellText;
}
