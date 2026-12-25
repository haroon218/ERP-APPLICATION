import { ChangeDetectionStrategy, Component, Signal, computed, inject, input } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { catchError, of } from 'rxjs';
import { LookupApi, Uom, Warehouse } from '../../shared/data/lookup.api';
import { PrintDoc, PrintService } from '../../shared/data/print.service';
import { ButtonComponent, IconComponent } from '../../shared/ui';

/** Documents of buying and the warehouse that the server prints (GET /print-data/doc-types). */
export type StockDoc = 'purchase.purchase_order' | 'purchase.grn' | 'purchase.purchase_return' | 'purchase.vendor_bill' | 'wms.pick_list' | 'wms.packing_slip';

/** Prints a document in the company's own layout. */
@Component({
  selector: 'erp-print-button',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonComponent, IconComponent],
  template: `<button erp-button type="button" data-print [loading]="printer.busy()" (click)="print()"><erp-icon name="print" [size]="16" />{{ label() }}</button>`,
})
export class PrintButtonComponent {
  protected readonly printer = inject(PrintService);
  readonly doc = input.required<StockDoc>();
  readonly id = input.required<string>();
  readonly label = input('Print');

  protected print(): void {
    this.printer.print(this.doc() as unknown as PrintDoc, this.id());
  }
}

/** Unit codes by id ("kg"), for lines that carry only the id. Call in an injection context. */
export function unitCodes(): Signal<Record<string, string>> {
  const list = toSignal(inject(LookupApi).uoms().pipe(catchError(() => of([] as Uom[]))), { initialValue: [] as Uom[] });
  return computed(() => Object.fromEntries(list().map((u) => [u.id, u.code])));
}

/** Warehouse names by id. Call in an injection context. */
export function warehouseNames(): Signal<Record<string, string>> {
  const list = toSignal(inject(LookupApi).warehouses().pipe(catchError(() => of([] as Warehouse[]))), { initialValue: [] as Warehouse[] });
  return computed(() => Object.fromEntries(list().map((w) => [w.id, w.name])));
}
