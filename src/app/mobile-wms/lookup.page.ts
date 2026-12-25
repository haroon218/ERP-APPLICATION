import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { Observable, catchError, forkJoin, map, of, switchMap } from 'rxjs';
import { LookupApi } from '../shared/data/lookup.api';
import { IconComponent } from '../shared/ui/icon';
import { QtyPipe } from '../shared/pipes/format.pipes';
import { BinQty, BinScan, ItemScan, WmsApi, WmsWarehouse } from '../features/wms/wms.api';
import { ScanInputComponent, isNil } from './scanner';

/** A stock line with the names the handheld shows. */
export interface StockLine extends BinQty {
  item_name: string;
  item_code: string;
  lot_no: string;
}

export interface LookupResult {
  code: string;
  item: ItemScan | null;
  bin: BinScan | null;
  /** Item scan locations, or bin contents, with item and lot names. */
  lines: StockLine[];
}

/** Names of items and lots by id, for stock lines that carry only ids. */
export function nameLines(lines: BinQty[], items: Map<string, { code: string; name: string }>, lots: Map<string, string>): StockLine[] {
  return lines.map((l) => ({
    ...l,
    item_code: items.get(l.item_id)?.code ?? '',
    item_name: items.get(l.item_id)?.name ?? '',
    lot_no: isNil(l.lot_id) ? '' : (lots.get(l.lot_id) ?? ''),
  }));
}

/** Scan or type a code: it is looked up as a bin label and as an item barcode at the same time. */
@Component({
  selector: 'erp-mobile-lookup',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, QtyPipe, ScanInputComponent, IconComponent],
  template: `
    <erp-scan-input [label]="'scanner.lookup.scan' | transloco" [goLabel]="'scanner.go' | transloco" [disabled]="!wh.id() || busy()" (scanned)="lookup($event)" />
    @if (!wh.id()) {
      <p class="m-msg warn">{{ 'scanner.chooseWarehouse' | transloco }}</p>
    } @else if (busy()) {
      <p class="m-muted" role="status">{{ 'scanner.looking' | transloco }}</p>
    } @else if (result(); as r) {
      @if (!r.item && !r.bin) {
        <p class="m-msg bad" role="alert">{{ 'scanner.lookup.notFound' | transloco: { code: r.code } }}</p>
      }
      @if (r.item; as i) {
        <section class="m-card">
          <span class="m-tag">{{ 'scanner.lookup.item' | transloco }}</span>
          <span class="m-big">{{ i.name }}</span>
          <span class="m-muted">{{ i.code }} · {{ i.uom }}</span>
        </section>
      }
      @if (r.bin; as b) {
        <section class="m-card">
          <span class="m-tag">{{ 'scanner.lookup.bin' | transloco }}</span>
          <span class="m-big">{{ b.bin.code }}</span>
          <span class="m-muted">{{ 'scanner.binType.' + b.bin.bin_type | transloco }}</span>
          @if (b.bin.frozen) {
            <span class="m-msg warn">{{ 'scanner.lookup.frozen' | transloco }}</span>
          }
        </section>
      }
      @if (r.item || r.bin) {
        <h2 class="m-muted">{{ (r.item ? 'scanner.lookup.where' : 'scanner.lookup.holds') | transloco }}</h2>
        @if (!r.lines.length) {
          <p class="m-muted">{{ 'scanner.lookup.noStock' | transloco }}</p>
        }
        <ul class="m-list">
          @for (l of r.lines; track $index) {
            <li class="m-card">
              <div class="m-row">
                <strong>{{ r.item ? l.bin_code : l.item_name || l.item_code }}</strong>
                <span class="m-big">{{ l.qty | qty }}</span>
              </div>
              <span class="m-muted">
                @if (!r.item) {
                  {{ l.item_code }}
                }
                @if (l.lot_no) {
                  · {{ 'scanner.lot' | transloco }} {{ l.lot_no }}
                }
                @if (l.state && l.state !== 'available') {
                  · {{ 'scanner.state.' + l.state | transloco }}
                }
              </span>
            </li>
          }
        </ul>
      }
    } @else {
      <p class="m-empty"><erp-icon name="scan" [size]="32" />{{ 'scanner.lookup.hint' | transloco }}</p>
    }
  `,
})
export class MobileLookupPage {
  private readonly api = inject(WmsApi);
  private readonly lookups = inject(LookupApi);
  protected readonly wh = inject(WmsWarehouse);

  protected readonly busy = signal(false);
  protected readonly result = signal<LookupResult | null>(null);

  protected lookup(code: string): void {
    const wh = this.wh.id();
    if (!wh) return;
    this.busy.set(true);
    forkJoin({
      item: this.api.scanItem(wh, code).pipe(catchError(() => of(null))),
      bin: this.api.scanBin(wh, code).pipe(catchError(() => of(null))),
    })
      .pipe(
        switchMap(({ item, bin }) => {
          const lines = item?.locations ?? bin?.contents ?? [];
          return this.names(lines, item).pipe(map((named) => ({ code, item, bin, lines: named })));
        }),
      )
      .subscribe({
        next: (r) => {
          this.result.set(r);
          this.busy.set(false);
        },
        error: () => {
          this.result.set({ code, item: null, bin: null, lines: [] });
          this.busy.set(false);
        },
      });
  }

  /** Item and lot names for the lines (at most 10 items are looked up; the rest show their code). */
  private names(lines: BinQty[], item: ItemScan | null): Observable<StockLine[]> {
    const ids = [...new Set(lines.map((l) => l.item_id))].slice(0, 10);
    if (!ids.length) return of([]);
    const reads = ids.map((id) =>
      forkJoin({
        item:
          item && id === item.item_id
            ? of({ id, code: item.code, name: item.name })
            : this.lookups.item(id).pipe(
                map((i) => ({ id, code: i.code, name: i.name })),
                catchError(() => of({ id, code: '', name: '' })),
              ),
        lots: this.lookups.itemLots(id).pipe(catchError(() => of([]))),
      }),
    );
    return forkJoin(reads).pipe(
      map((all) => {
        const items = new Map(all.map((a) => [a.item.id, { code: a.item.code, name: a.item.name }]));
        const lots = new Map(all.flatMap((a) => a.lots.map((l) => [l.lot_id, l.lot_no] as [string, string])));
        return nameLines(lines, items, lots);
      }),
    );
  }
}
