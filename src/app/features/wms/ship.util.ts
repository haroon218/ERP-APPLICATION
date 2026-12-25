import { opt } from '../../shared/util/body';
import { dec, sum, toQtyString } from '../../shared/util/decimal';
import { hasId } from '../../shared/util/ids';
import { OrderToShipDetail, PackRequest, PickRequest, PickStrategy, SlipCarton, WmsTask } from './wms.api';

/** One order (or transfer) to pick, with what must be taken for it. */
export interface PickOrder {
  source_type: string;
  source_id: string;
  lines: { line_id?: string; item_id: string; lot_id?: string; qty: string }[];
}

/** What stands where for one item of an order. Quantities are in the base unit. */
export interface ShipRow {
  item_id: string;
  item_name: string;
  uom: string;
  /** Ordered and not delivered yet. */
  open: string;
  /** Open and on no pick task yet. */
  toPick: string;
  /** On a pick task, still on the shelf. */
  picking: string;
  /** Picked and in no carton yet. */
  toPack: string;
  /** In cartons that have not left. */
  ready: string;
}

type Dec = ReturnType<typeof dec>;

const LIVE = ['open', 'assigned', 'in_progress'];
const max0 = (v: Dec): Dec => (v.gt(0) ? v : dec(0));
const total = (list: string[]): Dec => sum(list);

/** Item code and lot number identify stock in a carton: the packing slip carries no ids. */
function packedOf(cartons: SlipCarton[], code: string, status?: string): Dec {
  return total(cartons.filter((c) => c.status !== 'cancelled' && (!status || c.status === status)).flatMap((c) => c.lines.filter((l) => l.item_code === code).map((l) => l.qty)));
}

/** How far each item of the order is: to pick, being picked, to pack and ready to go. */
export function shipRows(lines: OrderToShipDetail['lines'], tasks: WmsTask[], cartons: SlipCarton[], codes: Record<string, string>): ShipRow[] {
  const ids = [...new Set(lines.map((l) => l.item_id))];
  return ids.map((id) => {
    const mine = lines.filter((l) => l.item_id === id);
    const picks = tasks.filter((t) => t.item_id === id && t.status !== 'cancelled');
    const open = max0(total(mine.map((l) => l.qty)).minus(total(mine.map((l) => l.qty_delivered))));
    const done = total(picks.map((t) => t.qty_done));
    const picking = total(picks.filter((t) => LIVE.includes(t.status)).map((t) => dec(t.qty).minus(dec(t.qty_done)).toString()));
    const code = codes[id] ?? '';
    const packed = code ? packedOf(cartons, code) : dec(0);
    const shipped = code ? packedOf(cartons, code, 'shipped') : dec(0);
    return {
      item_id: id,
      item_name: mine[0].item_name,
      uom: mine[0].uom,
      open: open.toString(),
      toPick: max0(open.minus(picking).minus(max0(done.minus(shipped)))).toString(),
      picking: picking.toString(),
      toPack: max0(done.minus(packed)).toString(),
      ready: (code ? packedOf(cartons, code, 'packed') : dec(0)).toString(),
    };
  });
}

/** What is picked and not yet in a carton, per item and lot. `lotNos` names the lots by id. */
export function packLots(tasks: WmsTask[], cartons: SlipCarton[], codes: Record<string, string>, lotNos: Record<string, string>): { item_id: string; lot_id: string; qty: string }[] {
  const picked = new Map<string, { item_id: string; lot_id: string; qty: Dec }>();
  for (const t of tasks) {
    if (t.status === 'cancelled' || !dec(t.qty_done).gt(0)) continue;
    const lot = hasId(t.lot_id) ? t.lot_id : '';
    const key = `${t.item_id}/${lot}`;
    const row = picked.get(key) ?? { item_id: t.item_id, lot_id: lot, qty: dec(0) };
    row.qty = row.qty.plus(dec(t.qty_done));
    picked.set(key, row);
  }
  const packed = cartons.filter((c) => c.status !== 'cancelled').flatMap((c) => c.lines.map((l) => ({ code: l.item_code, lot: l.lot_no, left: dec(l.qty) })));
  // Exact lots first; a lot that is sold out has no name any more and takes what is left over.
  const take = (row: { item_id: string; lot_id: string; qty: Dec }, exact: boolean): void => {
    for (const p of packed) {
      if (p.code !== codes[row.item_id] || !p.left.gt(0)) continue;
      const known = !row.lot_id || lotNos[row.lot_id] !== undefined;
      if (exact ? !known || p.lot !== (row.lot_id ? lotNos[row.lot_id] : '') : known) continue;
      const n = p.left.lt(row.qty) ? p.left : row.qty;
      row.qty = row.qty.minus(n);
      p.left = p.left.minus(n);
    }
  };
  const rows = [...picked.values()];
  rows.forEach((r) => take(r, true));
  rows.forEach((r) => take(r, false));
  return rows.filter((r) => r.qty.gt(0)).map((r) => ({ item_id: r.item_id, lot_id: r.lot_id, qty: r.qty.toString() }));
}

/**
 * What to put in the next carton: the picked goods, but not more than the order still needs. An order can have more
 * picked than ordered when it was put on pick tasks twice; the server refuses to ship that.
 */
export function packPlan(lots: { item_id: string; lot_id: string; qty: string }[], rows: Pick<ShipRow, 'item_id' | 'open' | 'ready'>[]): { item_id: string; lot_id: string; qty: string; max: string }[] {
  const room = new Map(rows.map((r) => [r.item_id, max0(dec(r.open).minus(dec(r.ready)))]));
  return lots.map((l) => {
    const left = room.get(l.item_id) ?? dec(0);
    const qty = left.lt(dec(l.qty)) ? left : dec(l.qty);
    room.set(l.item_id, left.minus(qty));
    return { ...l, qty: qty.toString(), max: l.qty };
  });
}

/** The pick lines of an order: what is open and on no pick task yet. */
export function pickOrder(sourceType: string, sourceId: string, rows: Pick<ShipRow, 'item_id' | 'toPick'>[]): PickOrder {
  return {
    source_type: sourceType,
    source_id: sourceId,
    lines: rows.filter((r) => dec(r.toPick).gt(0)).map((r) => ({ item_id: r.item_id, qty: toQtyString(r.toPick) })),
  };
}

/** POST /picks body for one or more orders. */
export function pickBody(warehouseId: string, strategy: PickStrategy, stagingBinId: string | null, orders: PickOrder[]): PickRequest {
  return { warehouse_id: warehouseId, strategy, staging_bin_id: stagingBinId ?? undefined, orders: orders.filter((o) => o.lines.length) };
}

export interface CartonForm {
  type: string;
  weight: string;
  length: string;
  width: string;
  height: string;
}

/** POST /packages body: one carton of the order. */
export function packBody(warehouseId: string, sourceType: string, sourceId: string, binId: string | null, carton: CartonForm, lines: { item_id: string; lot_id: string; qty: string }[]): PackRequest {
  const size = (v: string): string | undefined => (v !== '' && dec(v).gt(0) ? v : undefined);
  return {
    warehouse_id: warehouseId,
    source_type: sourceType,
    source_id: sourceId,
    bin_id: binId ?? undefined,
    carton_type: opt(carton.type),
    weight: size(carton.weight),
    length: size(carton.length),
    width: size(carton.width),
    height: size(carton.height),
    lines: lines.filter((l) => l.qty !== '' && dec(l.qty).gt(0)).map((l) => ({ item_id: l.item_id, lot_id: l.lot_id || undefined, qty: toQtyString(l.qty) })),
  };
}

/** The step an order is at: pick, pack, ship, or done. */
export function shipStep(rows: ShipRow[]): 'Pick' | 'Pack' | 'Ship' | 'Done' {
  const any = (k: 'toPick' | 'picking' | 'toPack' | 'ready'): boolean => rows.some((r) => dec(r[k]).gt(0));
  if (any('toPack')) return 'Pack';
  if (any('toPick') || any('picking')) return 'Pick';
  return any('ready') ? 'Ship' : 'Done';
}
