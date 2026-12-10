import { Pipe, PipeTransform } from '@angular/core';
import { DecimalLike, formatMoney, formatQty, moneyOrDash } from '../util/decimal';

/** `{{ total | money }}` → "21,000.00". Values stay strings; no float math. */
@Pipe({ name: 'money' })
export class MoneyPipe implements PipeTransform {
  transform(value: DecimalLike, decimals = 2, symbol = ''): string {
    return formatMoney(value, decimals, symbol);
  }
}

/** `{{ row.value | moneyOrDash }}` → "48,100.00", or "—" when the server hid the figure (null). */
@Pipe({ name: 'moneyOrDash' })
export class MoneyOrDashPipe implements PipeTransform {
  transform(value: DecimalLike, decimals = 2): string {
    return moneyOrDash(value, decimals);
  }
}

/** `{{ qty | qty: 3 : 'kg' }}` → "240.5 kg". */
@Pipe({ name: 'qty' })
export class QtyPipe implements PipeTransform {
  transform(value: DecimalLike, precision = 3, uom = ''): string {
    return formatQty(value, precision, uom);
  }
}

/** `{{ row.doc_date | day }}` → "2026-12-10" (from RFC 3339 or a plain date). */
@Pipe({ name: 'day' })
export class DayPipe implements PipeTransform {
  transform(value: string | null | undefined): string {
    return value ? value.slice(0, 10) : '';
  }
}
