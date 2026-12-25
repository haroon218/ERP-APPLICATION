import { dec } from '../../shared/util/decimal';
import { ItemLine } from '../../shared/util/doc-lines';

/** Discount typed on a line. A line sold by amount has none: the amount is already what is paid. */
export function lineDiscount(l: ItemLine): string {
  const d = l['discount'];
  return !l.by_amount && typeof d === 'string' && d !== '' && dec(d).gt(0) ? d : '';
}
