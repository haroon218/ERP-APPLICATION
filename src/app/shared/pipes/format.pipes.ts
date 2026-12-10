import { Pipe, PipeTransform } from '@angular/core';
import { DecimalLike, formatMoney, formatQty } from '../util/decimal';

/** `{{ total | money }}` → "21,000.00". Values stay strings; no float math. */
@Pipe({ name: 'money' })
export class MoneyPipe implements PipeTransform {
  transform(value: DecimalLike, decimals = 2, symbol = ''): string {
    return formatMoney(value, decimals, symbol);
  }
}

/** `{{ qty | qty: 3 : 'kg' }}` → "240.5 kg". */
@Pipe({ name: 'qty' })
export class QtyPipe implements PipeTransform {
  transform(value: DecimalLike, precision = 3, uom = ''): string {
    return formatQty(value, precision, uom);
  }
}
