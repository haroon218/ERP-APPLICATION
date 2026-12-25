import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { TableLazyLoadEvent, TableModule } from 'primeng/table';
import { ProblemDetails } from '../../core/errors/problem';
import { formatMoney, formatQty } from '../util/decimal';
import { BadgeComponent, ButtonComponent, EmptyStateComponent, ErrorStateComponent, SkeletonComponent, Tone } from './basics';

export interface GridColumn<T = Record<string, unknown>> {
  field: string;
  header: string;
  type?: 'text' | 'money' | 'qty' | 'date' | 'badge';
  /** Server-side sortable field. */
  sortable?: boolean;
  width?: string;
  /** Custom text for the cell. */
  format?: (row: T) => string;
  /** Badge tone for `type: 'badge'`. */
  tone?: (row: T) => Tone;
}

export interface GridSort {
  field: string;
  dir: 'asc' | 'desc';
}

/**
 * Server-side data grid: the parent owns the rows and loads the next keyset page on `loadMore`.
 * There is no page number and no total count (docs/16-api-design.md Section 2).
 */
@Component({
  selector: 'erp-data-grid',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, TableModule, BadgeComponent, ButtonComponent, EmptyStateComponent, ErrorStateComponent, SkeletonComponent],
  template: `
    @if (error()) {
      <erp-error-state [problem]="error()" (retry)="retry.emit()" />
    } @else if (loading() && rows().length === 0) {
      <div class="pad"><erp-skeleton [lines]="8" height="28px" /></div>
    } @else if (rows().length === 0) {
      <erp-empty-state [title]="emptyTitle()" [message]="emptyMessage()">
        <ng-content select="[grid-empty-action]" />
      </erp-empty-state>
    } @else {
      <p-table
        [value]="rows()"
        [lazy]="true"
        (onLazyLoad)="onLazy($event)"
        [scrollable]="true"
        [scrollHeight]="scrollHeight()"
        [rowHover]="true"
        [dataKey]="dataKey()"
        size="small"
        [tableStyle]="{ 'min-width': minWidth() }"
      >
        <ng-template #header>
          <tr>
            @for (c of columns(); track c.field) {
              @if (c.sortable) {
                <th [pSortableColumn]="c.field" [style.width]="c.width" [class.num]="isNum(c)">
                  {{ c.header }} <p-sortIcon [field]="c.field" />
                </th>
              } @else {
                <th [style.width]="c.width" [class.num]="isNum(c)">{{ c.header }}</th>
              }
            }
          </tr>
        </ng-template>
        <ng-template #body let-row>
          <tr class="row" tabindex="0" (click)="rowClick.emit(row)" (keydown.enter)="rowClick.emit(row)">
            @for (c of columns(); track c.field; let first = $first) {
              <td [class.num]="isNum(c)" [class.lead]="first && !isNum(c)">
                @if (c.type === 'badge') {
                  @if (cell(row, c)) {<erp-badge [tone]="c.tone ? c.tone(row) : 'neutral'">{{ cell(row, c) }}</erp-badge>}
                } @else {
                  <bdi>{{ cell(row, c) }}</bdi>
                }
              </td>
            }
          </tr>
        </ng-template>
      </p-table>
      <footer>
        <span>{{ 'common.loadedN' | transloco: { n: rows().length } }}</span>
        @if (hasMore()) {
          <button erp-button size="sm" type="button" [loading]="loading()" (click)="loadMore.emit()">{{ 'common.loadMore' | transloco }}</button>
        }
      </footer>
    }
  `,
  styles: `
    :host {
      display: block;
    }
    .pad {
      padding: var(--sp-4);
    }
    .row {
      cursor: pointer;
    }
    .lead {
      font-weight: 550;
    }
    .num {
      text-align: end;
      font-variant-numeric: tabular-nums;
    }
    footer {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 9px 14px;
      color: var(--text-muted);
      font-size: 12.5px;
      border-top: 1px solid var(--border);
    }
  `,
})
export class DataGridComponent<T extends object> {
  readonly columns = input.required<GridColumn<T>[]>();
  readonly rows = input.required<T[]>();
  readonly loading = input(false);
  readonly error = input<ProblemDetails | null>(null);
  readonly hasMore = input(false);
  readonly dataKey = input('id');
  readonly scrollHeight = input('calc(100vh - 260px)');
  readonly emptyTitle = input('Nothing here yet');
  readonly emptyMessage = input('');
  readonly moneyDecimals = input(2);
  readonly loadMore = output<void>();
  readonly retry = output<void>();
  readonly rowClick = output<T>();
  readonly sortChange = output<GridSort>();

  protected readonly minWidth = computed(() => `${Math.max(this.columns().length * 110, 480)}px`);

  protected isNum(c: GridColumn<T>): boolean {
    return c.type === 'money' || c.type === 'qty';
  }

  protected cell(row: T, c: GridColumn<T>): string {
    if (c.format) return c.format(row);
    const v = (row as Record<string, unknown>)[c.field];
    if (v === null || v === undefined || v === '') return '';
    if (c.type === 'money') return formatMoney(String(v), this.moneyDecimals());
    if (c.type === 'qty') return formatQty(String(v));
    if (c.type === 'date') return String(v).slice(0, 10);
    return String(v);
  }

  protected onLazy(e: TableLazyLoadEvent): void {
    if (typeof e.sortField === 'string' && e.sortField) {
      this.sortChange.emit({ field: e.sortField, dir: e.sortOrder === -1 ? 'desc' : 'asc' });
    }
  }
}
