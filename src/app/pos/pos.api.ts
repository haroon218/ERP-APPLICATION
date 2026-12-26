import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { ApiClient } from '../core/http/api-client';
import type { PosMenu, PromoQuote, PromoQuoteLine } from './pos-cart';

/**
 * POS API (backend/internal/modules/pos/http.go, mounted at /api/v1/pos). Money and quantities are
 * decimal strings. Business dates in bodies are YYYY-MM-DD.
 */

/** pos.Terminal */
export interface Terminal {
  id: string;
  company_id: string;
  branch_id: string | null;
  warehouse_id: string;
  code: string;
  name: string;
  /** Register printer settings as saved; `paper` ("thermal58" | "thermal80") is read when present. */
  printer: { paper?: string } | null;
  max_line_discount_pct: string | null;
  variance_threshold: string;
  /** Added to a table order's bill (restaurant); "0" adds none. */
  service_charge_pct?: string;
  is_active: boolean;
  open_shift_id: string | null;
  version: number;
}

/** GET /pos/lookup: one item by barcode or item code, priced for one unit of `uom`. */
export interface LookupResult {
  item_id: string;
  code: string;
  name: string;
  item_type: string;
  status: string;
  barcode: string;
  uom_id: string;
  uom: string;
  /** Base units in one `uom`. */
  factor: string;
  base_uom: string;
  /** Price of one `uom`. */
  price: string;
  /** 0 when the caller may not see it. */
  min_price: string;
  /** Available in the terminal's warehouse, base unit. */
  stock: string;
  /** "dual" when the item is kept in two measures (sets and their weight). */
  track_mode?: string;
  /** none | lot | serial; `serial` is the IMEI that was scanned (it found the item). */
  tracking?: string;
  serial?: string;
  /** The second unit of a dual item ("g"), else "". */
  secondary_uom?: string;
  /** Sale price of one kg of the second measure; "0" when the item has none. */
  kg_price?: string;
  /** Batches the till may sell now, first to expire first; expired ones never come (pharmacy). */
  lots?: LookupLot[];
  /** Pharmacy (X5): prescription and controlled medicines need the doctor and patient; MRP per base unit. */
  schedule?: DrugSchedule;
  generic_name?: string;
  mrp?: string;
  /** Items the till suggests with this one (X7): a phone's case and charger. */
  accessories?: PosAccessory[];
  /** Sizes and colours made from this item (phase P): the till asks which one. */
  variants?: PosAccessory[];
}

/** An item suggested with another at the till. */
export interface PosAccessory {
  id: string;
  code: string;
  name: string;
  sale_price: string;
}

export type DrugSchedule = 'otc' | 'prescription' | 'controlled';

/** Doctor and patient of a sale of prescription or controlled medicines (X5, ADR-0048). */
export interface Prescription {
  doctor_name: string;
  doctor_reg_no?: string;
  patient_name: string;
  patient_phone?: string;
  rx_no?: string;
}

/** Another brand of the same generic and strength (GET /inventory/items/{id}/substitutes). */
export interface Substitute {
  item_id: string;
  code: string;
  name: string;
  strength: string;
  sale_price: string;
  mrp: string | null;
  on_hand: string;
}

export interface LookupLot {
  lot_id: string;
  lot_no: string;
  expiry_date: string | null;
  qty: string;
}

/** pos.Shift */
export interface Shift {
  id: string;
  company_id: string;
  terminal_id: string;
  shift_no: number;
  status: 'open' | 'closed' | string;
  business_date: string;
  opening_float: string;
  opened_at: string;
  opened_by: string | null;
  closed_at: string | null;
  closed_by: string | null;
  expected_cash: string | null;
  counted_cash: string | null;
  variance: string | null;
  version: number;
}

export interface OpenShiftRequest {
  terminal_id: string;
  opening_float: string;
  business_date?: string;
  notes?: string;
}

export interface Denomination {
  value: string;
  count: number;
}

export interface TenderTotal {
  method: string;
  count: number;
  amount: string;
}

export interface CategoryTotal {
  category_id: string;
  name: string;
  receipts: number;
  qty: string;
  sales: string;
}

/** X (open shift snapshot) or Z (at close) report: pos.Report. */
export interface ShiftReport {
  kind: 'x' | 'z';
  shift_id: string;
  shift_no: number;
  terminal_id: string;
  terminal_code: string;
  status: string;
  business_date: string;
  opened_at: string;
  closed_at?: string;
  generated_at: string;
  receipts: number;
  first_receipt: string;
  last_receipt: string;
  gross_sales: string;
  discounts: string;
  rounding: string;
  tax: string;
  net_sales: string;
  credit_sales: string;
  voids: number;
  void_total: string;
  returns: number;
  returns_total: string;
  cash_refunds: string;
  other_refunds: string;
  tenders: TenderTotal[] | null;
  categories: CategoryTotal[] | null;
  opening_float: string;
  cash_sales: string;
  cash_in: string;
  cash_out: string;
  drops: string;
  expected_cash: string;
  counted_cash?: string;
  variance?: string;
  held_carts: number;
}

export interface CloseResult {
  shift: Shift;
  z_report: ShiftReport;
}

export type CashKind = 'in' | 'out' | 'drop';

export interface CashMovementRequest {
  kind: CashKind;
  amount: string;
  reason?: string;
  account_code?: string;
}

export interface CashMovement {
  id: string;
  shift_id: string;
  kind: CashKind;
  amount: string;
  reason: string;
  drawer_cash: string;
}

/** cod = cash on delivery: the rider collects it at the door (R3, ADR-0040). */
export type TenderMethod =
  'cash' | 'card' | 'bank' | 'wallet' | 'cheque' | 'cod' | 'gift_card' | 'store_credit' | 'points';

export interface SaleLineInput {
  /** Serial numbers / IMEIs sold (serial items), one per unit. */
  serials?: string[];
  item_id: string;
  qty?: string;
  uom_id?: string;
  unit_price?: string;
  /** Sell by amount: the money asked for; the server works out the quantity. */
  amount?: string;
  discount?: string;
  /** The batch the pharmacist chose; left out, the server takes the first to expire. */
  lot_id?: string;
  /** Sold by the weight on the scale: price_basis qty2, qty2 in price_uom, unit_price per price_uom. */
  price_basis?: 'qty2';
  price_uom?: string;
  qty2?: string;
  /** Menu choices (option ids) and the cook's note (R1, ADR-0038). */
  modifiers?: string[];
  note?: string;
}

export interface TenderInput {
  method: TenderMethod;
  amount: string;
  reference?: string;
}

/** POST /pos/sales body, and one receipt of POST /pos/sync. */
export interface SaleInput {
  shift_id: string;
  customer_id?: string;
  date?: string;
  due_date?: string;
  lines: SaleLineInput[];
  tenders: TenderInput[];
  override_credit?: boolean;
  notes?: string;
  /** Device id of the receipt: the invoice's idempotency key. */
  client_uuid: string;
  /** When the receipt was rung up offline (RFC 3339). */
  offline_at?: string;
  /** Pharmacy: doctor and patient (X5). */
  prescription?: Prescription;
  /**
   * Supervisor approvals by action (pos.discount.override, sales.price.override,
   * sales.price.below_min), each a token from POST /auth/overrides bound to client_uuid.
   */
  overrides?: Record<string, string>;
  /** How the order is served (R3, ADR-0040); a till without order types sends none. */
  order_type?: OrderType;
  /** A coupon code (R5, ADR-0042); its discount is spread over the lines by the till. */
  coupon_code?: string;
  table_id?: string;
  covers?: number;
  delivery?: DeliveryInput;
}

export type OrderType = 'dine_in' | 'takeaway' | 'delivery';

/** The delivery part of a till sale. */
export interface DeliveryInput {
  customer_name?: string;
  phone: string;
  address: string;
  zone_id?: string;
  rider_id?: string;
  notes?: string;
}

/** pos.Zone: a delivery area; its charge is a service item sold at the charge. */
export interface DeliveryZone {
  id: string;
  name: string;
  item_id: string;
  item_code: string;
  charge: string;
  free_above: string | null;
  is_active: boolean;
}

/** pos.Rider with the cash on delivery not yet handed in and the orders on the road. */
export interface Rider {
  id: string;
  name: string;
  phone: string;
  is_active: boolean;
  cash_due: string;
  out: number;
}

export type DeliveryStatus = 'preparing' | 'out' | 'delivered' | 'returned';

/** pos.Delivery: one delivery order on the board. */
export interface Delivery {
  id: string;
  invoice_id: string;
  doc_no: string;
  customer_name: string;
  phone: string;
  address: string;
  zone_id: string;
  zone_name: string;
  rider_id: string;
  rider_name: string;
  charge: string;
  total: string;
  cod_amount: string;
  status: DeliveryStatus;
  notes: string;
  created_at: string;
  out_at: string | null;
  delivered_at: string | null;
  returned_at: string | null;
  settled_at: string | null;
}

/** What the last delivery to a phone number used. */
export interface DeliveryLookup {
  phone: string;
  customer_name: string;
  address: string;
  zone_id: string;
  orders: number;
}

export interface Settlement {
  rider_id: string;
  amount: string;
  orders: number;
  drawer_cash: string;
}

// ---------- kitchens (R4, ADR-0041) ----------

export interface KitchenStation {
  id: string;
  name: string;
  sort: number;
  is_active: boolean;
  category_ids: string[];
  item_ids: string[];
}

export type KitchenStatus = 'new' | 'preparing' | 'ready' | 'served' | 'voided';

export interface KitchenTicketLine {
  id: string;
  line_no: number;
  station_id: string | null;
  station_name: string;
  item_id: string | null;
  name: string;
  detail: string;
  qty: string;
  uom: string;
  voided_qty: string;
  status: KitchenStatus;
  started_at: string | null;
  ready_at: string | null;
  served_at: string | null;
  /** Why the kitchen refused the dish; unread until the till has seen it. */
  reject_reason: string;
  reject_unread: boolean;
}

export interface KitchenTicketRow {
  id: string;
  ticket_no: number;
  business_date: string;
  table_id: string | null;
  table_code: string;
  label: string;
  order_type: string;
  covers: number;
  created_at: string;
  created_by: string;
  /** A pending order waits to be accepted before it is cooked. */
  state: 'pending' | 'accepted' | 'rejected';
  due_at: string | null;
  alert_minutes: number;
  /** What the signed-in person may do with this order. */
  can_accept: boolean;
  can_reject: boolean;
  lines: KitchenTicketLine[];
}

/** pos.Board: what a till has to know about its orders. */
export interface OrderBoard {
  tickets: KitchenTicketRow[];
  sold_out: string[];
  void_reasons: string[];
  reject_reasons: string[];
  /** Waiting, being made, or cancelled and not read yet. */
  foodpanda?: FoodpandaOrder[];
}

export interface DecideBody {
  action: 'accept' | 'reject';
  prep_minutes?: number;
  line_ids?: string[];
  reason?: string;
  sold_out?: boolean;
}

/** How orders of one type are handled (Settings → Order Flow). */
export interface OrderRule {
  order_type: OrderType | 'foodpanda';
  accept: 'auto' | 'manual';
  prep_minutes: number;
  alert_minutes: number;
  free_change: boolean;
  accept_roles: string[];
  reject_roles: string[];
}

export interface OrderSettings {
  rules: OrderRule[];
  reject_reasons: string[];
  void_reasons: string[];
  roles: { id: string; name: string; can_accept: boolean; can_reject: boolean }[];
}

// ---------- Foodpanda ----------

/** pos.FoodpandaSettings; the password and the secret never come back. */
export interface FoodpandaSettings {
  is_active: boolean;
  api_url: string;
  username: string;
  has_password: boolean;
  has_secret: boolean;
  courier_pays: boolean;
  base_path: string;
  owes: string;
  outlets: FoodpandaOutlet[];
  version: number;
}

export interface FoodpandaOutlet {
  id: string;
  name: string;
  remote_id: string;
  chain_code: string;
  vendor_code: string;
  global_entity_id: string;
  terminal_id: string;
  terminal_name: string;
  is_active: boolean;
}

/** Whether an outlet is open on Foodpanda, in Foodpanda's words. */
export interface FoodpandaStore {
  availabilityState: string;
  changeable: boolean;
}

export interface FoodpandaLine {
  name: string;
  detail: string;
  qty: string;
  amount: string;
  remote_key: string;
  item_id: string | null;
  sold_out: boolean;
}

export interface FoodpandaOrder {
  id: string;
  outlet_name: string;
  code: string;
  short_code: string;
  kind: 'own_delivery' | 'vendor_delivery' | 'pickup';
  status: 'waiting' | 'accepted' | 'picked_up' | 'rejected' | 'cancelled';
  test: boolean;
  received_at: string;
  expires_at: string | null;
  wanted_at: string | null;
  customer: string;
  phone: string;
  address: string;
  comment: string;
  total: string;
  collect: string;
  lines: FoodpandaLine[];
  can_accept: boolean;
  can_reject: boolean;
  reject_reasons: string[];
  ready_at: string | null;
  courier_at: string | null;
  doc_no: string;
  note: string;
  told: '' | 'pending' | 'sent' | 'failed';
  told_error: string;
  unseen: boolean;
}

export interface FoodpandaDecideBody {
  action: 'accept' | 'reject';
  prep_minutes?: number;
  reason?: string;
  lines?: number[];
  sold_out?: boolean;
}

export interface SendTicketBody {
  shift_id: string;
  table_id?: string;
  label: string;
  order_type?: OrderType;
  covers?: number;
  lines: { item_id: string; name: string; detail?: string; qty: string; uom: string }[];
}

// ---------- coupons (R5, ADR-0042) ----------

/** pos.StoredValueCard (gift card or store-credit voucher, ADR-0020). */
export interface GiftCard {
  id: string;
  kind: 'gift_card' | 'store_credit';
  code: string;
  issued_amount: string;
  balance: string;
  status: 'active' | 'blocked';
  expires_on: string | null;
}

/** pos.LoyaltyProgram and pos.LoyaltyAccount (ADR-0020). */
export interface LoyaltyProgram {
  points_per_unit: string;
  point_value: string;
  min_redeem_points: string;
  is_active: boolean;
  version: number;
}
export interface LoyaltyAccount {
  customer_id: string;
  points: string;
  value: string;
  point_value: string;
}

export interface Coupon {
  id: string;
  code: string;
  name: string;
  kind: 'percent' | 'amount';
  value: string;
  min_bill: string | null;
  max_uses: number | null;
  valid_from: string | null;
  valid_to: string | null;
  is_active: boolean;
  uses: number;
}

export interface CouponOffer {
  coupon: Coupon;
  discount: string;
}

/** A sellable item for the till's menu grid. */
export interface MenuTile {
  id: string;
  code: string;
  name: string;
  category_id: string | null;
  sale_price: string;
}

export interface MenuCategory {
  id: string;
  name: string;
}

/** pos.SaleResult: the posted receipt. Cost and profit are 0 without sales.profit.view. */
export interface SaleResult {
  id: string;
  doc_no: string;
  kind: string;
  doc_date: string;
  customer_id: string;
  subtotal: string;
  discount_total: string;
  rounding: string;
  total: string;
  paid_amount: string;
  credit_amount: string;
  party_balance: string;
  warnings: string[] | null;
  lines:
    { id: string; item_id: string; qty: string; unit_price: string; line_total: string }[] | null;
  shift_id: string;
  terminal_id: string;
  cash_received: string;
  change_due: string;
  status: string;
  replayed?: boolean;
}

export interface SyncError {
  code: string;
  detail: string;
}

/** A rule an offline receipt broke at the counter; it posted anyway and waits for a supervisor's review. */
export interface SyncConflict {
  id: string;
  /** PRICE_CHANGED, ITEM_BLOCKED, NEGATIVE_STOCK, CREDIT_LIMIT, DISCOUNT_LIMIT, PERIOD_CLOSED, SHIFT_CLOSED */
  code: string;
  line_no?: number;
  item_id?: string;
  details: Record<string, unknown> | null;
}

/**
 * One receipt of a sync batch (docs/10 §8.2): accepted, accepted_with_conflict (posted, conflicts
 * queued for review), duplicate (already posted), held (kept on the server until stock is there or a
 * supervisor posts it) or failed (kept on the server with the error).
 */
export type SyncStatus = 'accepted' | 'accepted_with_conflict' | 'duplicate' | 'held' | 'failed';

export interface SyncItemResult {
  seq: number;
  client_uuid: string;
  status: SyncStatus | string;
  invoice_id?: string;
  doc_no?: string;
  total: string;
  change_due: string;
  warnings?: string[];
  conflicts?: SyncConflict[];
  error?: SyncError;
}

export interface SyncResult {
  batch_id: string;
  /** Includes the receipts accepted with conflicts. */
  accepted: number;
  with_conflicts: number;
  duplicates: number;
  held: number;
  failed: number;
  results: SyncItemResult[];
}

export interface SyncRequest {
  terminal_id: string;
  /** Left out when the batch mixes shifts: each receipt carries its own. */
  shift_id?: string;
  device_id: string;
  sales: SaleInput[];
}

export interface ReturnRequest {
  shift_id: string;
  receipt_no?: string;
  invoice_id?: string;
  lines: { invoice_line_id?: string; line_no?: number; qty: string }[];
  /** Empty: walk-in receipts get cash back; a customer's credit stays on the account. */
  refund_method?: '' | 'cash' | 'bank' | 'store_credit';
  reason: string;
  /** Without a receipt (X6): items back at today's price (or the one given); needs pos.return.no_receipt. */
  no_receipt?: boolean;
  items?: { item_id: string; qty: string; unit_price?: string }[];
}

export interface ExchangeRequest {
  shift_id: string;
  return: ReturnRequest;
  sale: SaleInput;
  /** How credit beyond the new goods is paid out. */
  refund_method?: 'cash' | 'store_credit';
}

export interface ExchangeResult {
  id: string;
  return: ReturnResult;
  sale: SaleResult | null;
  credit: string;
  applied: string;
  refunded: string;
  net_due: string;
  voucher?: { code: string; balance: string } | null;
}

export interface ReturnResult {
  id: string;
  doc_no: string;
  total: string;
  refunded: string;
  credit_kept: string;
  invoice_reduced: string;
  party_balance: string;
  shift_id: string;
  invoice_id: string;
  refund_method: string;
  /** The store-credit voucher a refund to store credit issued. */
  voucher?: { code: string; balance: string } | null;
}

/** pos.HeldCart. `cart` is whatever the register saved (see HeldCartBody). */
export interface HeldCart {
  id: string;
  terminal_id: string;
  shift_id: string | null;
  customer_id: string | null;
  label: string;
  cart: unknown;
  status: string;
  created_at: string;
}

export interface HoldRequest {
  terminal_id: string;
  shift_id?: string;
  customer_id?: string;
  /** A restaurant table: the cart is that table's open order. */
  table_id?: string;
  label: string;
  cart: unknown;
}

/** pos.Table: a dining table and its open order (a held cart), if any. */
export interface PosTable {
  id: string;
  code: string;
  area: string;
  seats: number;
  is_active: boolean;
  held_cart_id: string | null;
  open_since: string | null;
}

/** pos.DrawerOpen: a recorded no-sale opening. */
export interface DrawerOpen {
  id: string;
  shift_id: string;
  terminal_id: string;
  reason: string;
  opened_by?: string;
  approved_by?: string;
  opened_at: string;
}

/**
 * Register permissions. Voids, discounts over the limit, entered prices and the no-sale drawer
 * take a supervisor's PIN when the cashier lacks them (the server says which approval it needs);
 * returns and cash movements have no approval path yet and need a user who holds the permission.
 */
export const POS_PERMS = {
  sell: 'pos.sale.create',
  void: 'pos.sale.void',
  return: 'pos.return.create',
  cash: 'pos.cash.move',
  drawer: 'pos.drawer.open',
  openShift: 'pos.shift.open',
  closeShift: 'pos.shift.close',
  viewShift: 'pos.shift.view',
} as const;

/** POST /print body for a receipt (templates module). The response is the rendered HTML. */
export interface PrintRequest {
  doc_type: 'pos.receipt';
  id: string;
  paper: 'thermal80' | 'thermal58';
  output: 'html';
  reprint?: boolean;
  locale?: string;
}

const silent = { silent: true } as const;

@Injectable({ providedIn: 'root' })
export class PosApi {
  private readonly api = inject(ApiClient);

  terminals(): Observable<Terminal[]> {
    return this.api.list<Terminal>('/pos/terminals', undefined, silent).pipe(map((p) => p.data));
  }

  terminal(id: string): Observable<Terminal> {
    return this.api.get<Terminal>(`/pos/terminals/${id}`, undefined, silent);
  }

  lookup(terminalId: string, code: string): Observable<LookupResult> {
    return this.api.get<LookupResult>('/pos/lookup', { terminal_id: terminalId, code }, silent);
  }

  openShift(body: OpenShiftRequest, key: string): Observable<Shift> {
    return this.api.post<Shift>('/pos/shifts', body, { ...silent, idempotencyKey: key });
  }

  shift(id: string): Observable<Shift> {
    return this.api.get<Shift>(`/pos/shifts/${id}`, undefined, silent);
  }

  xReport(shiftId: string): Observable<ShiftReport> {
    return this.api.get<ShiftReport>(`/pos/shifts/${shiftId}/x-report`, undefined, silent);
  }

  zReport(shiftId: string): Observable<ShiftReport> {
    return this.api.get<ShiftReport>(`/pos/shifts/${shiftId}/z-report`, undefined, silent);
  }

  closeShift(
    shiftId: string,
    denominations: Denomination[],
    notes: string,
    key: string,
  ): Observable<CloseResult> {
    return this.api.post<CloseResult>(
      `/pos/shifts/${shiftId}/close`,
      { denominations, notes: notes || undefined },
      { ...silent, idempotencyKey: key },
    );
  }

  moveCash(shiftId: string, body: CashMovementRequest, key: string): Observable<CashMovement> {
    return this.api.post<CashMovement>(`/pos/shifts/${shiftId}/cash-movements`, body, {
      ...silent,
      idempotencyKey: key,
    });
  }

  /** No-sale drawer opening. A cashier without pos.drawer.open sends a supervisor's override token. */
  openDrawer(
    shiftId: string,
    reason: string,
    key: string,
    overrideToken?: string,
  ): Observable<DrawerOpen> {
    return this.api.post<DrawerOpen>(
      `/pos/shifts/${shiftId}/drawer-open`,
      { reason, override_token: overrideToken || undefined },
      { ...silent, idempotencyKey: key },
    );
  }

  /**
   * One receipt, online. The server posts a client_uuid once and replays it after that, so a resend
   * cannot post twice. The idempotency key is per attempt: a refused attempt (4xx) is stored under
   * its key, and the corrected resend (with an approval added) must not reuse it.
   */
  sell(body: SaleInput, key: string): Observable<SaleResult> {
    return this.api.post<SaleResult>('/pos/sales', body, { ...silent, idempotencyKey: key });
  }

  /** Up to 50 receipts rung up offline. Each posts on its own; the server never rejects a past sale. */
  sync(body: SyncRequest, key: string): Observable<SyncResult> {
    return this.api.post<SyncResult>('/pos/sync', body, { ...silent, idempotencyKey: key });
  }

  /** A cashier without pos.sale.void sends a supervisor's token approved for this receipt and its total. */
  void(
    invoiceId: string,
    reason: string,
    key: string,
    overrideToken?: string,
  ): Observable<{ invoice_id: string; status: string }> {
    return this.api.post(
      `/pos/receipts/${invoiceId}/void`,
      { reason, override_token: overrideToken || undefined },
      { ...silent, idempotencyKey: key },
    );
  }

  returnGoods(body: ReturnRequest, key: string): Observable<ReturnResult> {
    return this.api.post<ReturnResult>('/pos/returns', body, { ...silent, idempotencyKey: key });
  }

  /** Goods back and new goods in one go: the credit pays the new sale, the rest is paid or paid out. */
  exchange(body: ExchangeRequest, key: string): Observable<ExchangeResult> {
    return this.api.post<ExchangeResult>('/pos/exchanges', body, { ...silent, idempotencyKey: key });
  }

  hold(body: HoldRequest, key: string): Observable<HeldCart> {
    return this.api.post<HeldCart>('/pos/held-carts', body, { ...silent, idempotencyKey: key });
  }

  held(terminalId: string): Observable<HeldCart[]> {
    return this.api
      .list<HeldCart>('/pos/held-carts', { terminal_id: terminalId }, silent)
      .pipe(map((p) => p.data));
  }

  resume(id: string): Observable<HeldCart> {
    return this.api.post<HeldCart>(`/pos/held-carts/${id}/resume`, null, silent);
  }

  /** Dining tables in use (restaurant); none means the register is not in table mode. */
  /** Menu choices (sizes, toppings, add-ons) and which items ask for them. */
  menu(): Observable<PosMenu> {
    return this.api.get<PosMenu>('/inventory/menu', undefined, silent);
  }

  tables(): Observable<PosTable[]> {
    return this.api.list<PosTable>('/pos/tables', undefined, silent).pipe(map((p) => p.data));
  }

  // ---------- delivery (R3, ADR-0040) ----------

  zones(): Observable<DeliveryZone[]> {
    return this.api
      .list<DeliveryZone>('/pos/delivery-zones', undefined, silent)
      .pipe(map((p) => p.data));
  }

  saveZone(
    id: string | null,
    body: { name: string; charge: string; free_above?: string | null; is_active?: boolean },
  ): Observable<DeliveryZone> {
    return id
      ? this.api.put<DeliveryZone>(`/pos/delivery-zones/${id}`, body, silent)
      : this.api.post<DeliveryZone>('/pos/delivery-zones', body, silent);
  }

  riders(): Observable<Rider[]> {
    return this.api.list<Rider>('/pos/riders', undefined, silent).pipe(map((p) => p.data));
  }

  saveRider(
    id: string | null,
    body: { name: string; phone?: string; is_active?: boolean },
  ): Observable<Rider> {
    return id
      ? this.api.put<Rider>(`/pos/riders/${id}`, body, silent)
      : this.api.post<Rider>('/pos/riders', body, silent);
  }

  settleRider(id: string, shiftId: string): Observable<Settlement> {
    return this.api.post<Settlement>(`/pos/riders/${id}/settle`, { shift_id: shiftId }, silent);
  }

  deliveries(status = ''): Observable<Delivery[]> {
    return this.api
      .list<Delivery>('/pos/deliveries', status ? { status } : undefined, silent)
      .pipe(map((p) => p.data));
  }

  deliveryLookup(phone: string): Observable<DeliveryLookup> {
    return this.api.get<DeliveryLookup>('/pos/deliveries/lookup', { phone }, silent);
  }

  moveDelivery(
    id: string,
    body: {
      action: 'dispatch' | 'delivered' | 'returned';
      rider_id?: string;
      reason?: string;
      override_token?: string;
    },
  ): Observable<Delivery> {
    return this.api.post<Delivery>(`/pos/deliveries/${id}/actions`, body, silent);
  }

  /** Items for the menu grid (restaurants), with their categories. */
  menuTiles(): Observable<MenuTile[]> {
    return this.api
      .list<MenuTile>('/inventory/items', { status: 'active', sold: true, limit: 200 }, silent)
      .pipe(map((p) => p.data));
  }

  categories(): Observable<MenuCategory[]> {
    return this.api
      .list<MenuCategory>('/inventory/categories', undefined, silent)
      .pipe(map((p) => p.data));
  }

  // ---------- coupons (R5, ADR-0042) ----------

  // ---------- gift cards and loyalty (ADR-0020, X1) ----------

  sellGiftCard(body: {
    shift_id: string;
    amount: string;
    code?: string;
    method: string;
    reference?: string;
    customer_id?: string;
    expires_on?: string;
  }): Observable<GiftCard> {
    return this.api.post<GiftCard>('/pos/gift-cards', body, silent);
  }
  giftCard(code: string): Observable<GiftCard> {
    return this.api.get<GiftCard>(`/pos/gift-cards/${encodeURIComponent(code)}`, undefined, silent);
  }
  setGiftCardStatus(
    code: string,
    status: 'active' | 'blocked',
    reason: string,
  ): Observable<GiftCard> {
    return this.api.post<GiftCard>(
      `/pos/gift-cards/${encodeURIComponent(code)}/status`,
      { status, reason },
      silent,
    );
  }
  loyaltyProgram(): Observable<LoyaltyProgram> {
    return this.api.get<LoyaltyProgram>('/pos/loyalty/program', undefined, silent);
  }
  saveLoyaltyProgram(
    body: Omit<LoyaltyProgram, 'version'> & { version: number },
  ): Observable<LoyaltyProgram> {
    return this.api.put<LoyaltyProgram>('/pos/loyalty/program', body, silent);
  }
  /** Other brands of a medicine (X5). */
  substitutes(itemId: string): Observable<Substitute[]> {
    return this.api
      .get<{ items: Substitute[] }>(`/inventory/items/${itemId}/substitutes`, undefined, silent)
      .pipe(map((r) => r.items ?? []));
  }

  loyaltyAccount(customerId: string): Observable<LoyaltyAccount> {
    return this.api.get<LoyaltyAccount>(`/pos/loyalty/accounts/${customerId}`, undefined, silent);
  }

  coupons(): Observable<Coupon[]> {
    return this.api.list<Coupon>('/pos/coupons', undefined, silent).pipe(map((p) => p.data));
  }

  saveCoupon(
    id: string | null,
    body: Partial<Coupon> & { code: string; kind: string; value: string },
  ): Observable<Coupon> {
    return id
      ? this.api.put<Coupon>(`/pos/coupons/${id}`, body, silent)
      : this.api.post<Coupon>('/pos/coupons', body, silent);
  }

  /** What the promotions running now give each line of the cart (X1, ADR-0047). */
  quotePromotions(lines: PromoQuoteLine[], customerId?: string | null): Observable<PromoQuote> {
    return this.api.post<PromoQuote>('/pos/promotions/quote', customerId ? { lines, customer_id: customerId } : { lines }, silent);
  }

  checkCoupon(code: string, subtotal: string): Observable<CouponOffer> {
    return this.api.post<CouponOffer>('/pos/coupons/check', { code, subtotal }, silent);
  }

  // ---------- kitchens (R4, ADR-0041) ----------

  stations(): Observable<KitchenStation[]> {
    return this.api
      .list<KitchenStation>('/pos/kitchen-stations', undefined, silent)
      .pipe(map((p) => p.data));
  }

  saveStation(
    id: string | null,
    body: {
      name: string;
      sort: number;
      is_active: boolean;
      category_ids: string[];
      item_ids: string[];
    },
  ): Observable<KitchenStation> {
    return id
      ? this.api.put<KitchenStation>(`/pos/kitchen-stations/${id}`, body, silent)
      : this.api.post<KitchenStation>('/pos/kitchen-stations', body, silent);
  }

  sendTicket(body: SendTicketBody): Observable<KitchenTicketRow> {
    return this.api.post<KitchenTicketRow>('/pos/kitchen-tickets', body, silent);
  }

  kitchenTickets(stationId = '', served = false): Observable<KitchenTicketRow[]> {
    const q: Record<string, string> = {};
    if (stationId) q['station_id'] = stationId;
    if (served) q['served'] = 'true';
    return this.api
      .list<KitchenTicketRow>('/pos/kitchen-tickets', q, silent)
      .pipe(map((p) => p.data));
  }

  moveKitchenLines(
    lineIds: string[],
    status: 'preparing' | 'ready' | 'served',
  ): Observable<KitchenTicketLine[]> {
    return this.api
      .post<{ items: KitchenTicketLine[] }>(
        '/pos/kitchen-lines/status',
        { line_ids: lineIds, status },
        silent,
      )
      .pipe(map((p) => p.items ?? []));
  }

  orderBoard(): Observable<OrderBoard> {
    return this.api.get<OrderBoard>('/pos/order-board', undefined, silent);
  }

  decideTicket(id: string, body: DecideBody): Observable<KitchenTicketRow> {
    return this.api.post<KitchenTicketRow>(`/pos/kitchen-tickets/${id}/decide`, body, silent);
  }

  recallKitchenLines(line_ids: string[]): Observable<unknown> {
    return this.api.post('/pos/kitchen-lines/recall', { line_ids }, silent);
  }

  seenRejects(line_ids: string[]): Observable<unknown> {
    return this.api.post('/pos/kitchen-lines/seen', { line_ids }, silent);
  }

  kitchenLinesById(line_ids: string[]): Observable<KitchenTicketLine[]> {
    return this.api
      .post<{ items: KitchenTicketLine[] }>('/pos/kitchen-lines/lookup', { line_ids }, silent)
      .pipe(map((p) => p.items ?? []));
  }

  setSoldOut(item_id: string, sold_out: boolean): Observable<unknown> {
    return this.api.post('/pos/sold-out', { item_id, sold_out }, silent);
  }

  moveTable(cartId: string, table_id: string, label: string): Observable<unknown> {
    return this.api.post(`/pos/held-carts/${cartId}/move`, { table_id, label }, silent);
  }

  orderSettings(): Observable<OrderSettings> {
    return this.api.get<OrderSettings>('/pos/order-settings', undefined, silent);
  }

  saveOrderSettings(body: Omit<OrderSettings, 'roles'>): Observable<OrderSettings> {
    return this.api.put<OrderSettings>('/pos/order-settings', body, silent);
  }

  // ---------- Foodpanda ----------

  foodpandaSettings(): Observable<FoodpandaSettings> {
    return this.api.get<FoodpandaSettings>('/pos/foodpanda/settings', undefined, silent);
  }

  saveFoodpandaSettings(body: object): Observable<FoodpandaSettings> {
    return this.api.put<FoodpandaSettings>('/pos/foodpanda/settings', body, silent);
  }

  saveFoodpandaOutlet(id: string, body: object): Observable<FoodpandaSettings> {
    return id
      ? this.api.put<FoodpandaSettings>(`/pos/foodpanda/outlets/${id}`, body, silent)
      : this.api.post<FoodpandaSettings>('/pos/foodpanda/outlets', body, silent);
  }

  checkFoodpanda(): Observable<unknown> {
    return this.api.post('/pos/foodpanda/check', {}, silent);
  }

  foodpandaStore(outletId: string): Observable<FoodpandaStore[]> {
    return this.api
      .get<{ items: FoodpandaStore[] }>(`/pos/foodpanda/outlets/${outletId}/store`, undefined, silent)
      .pipe(map((p) => p.items ?? []));
  }

  setFoodpandaStore(outletId: string, body: { state: string; minutes: number; reason: string }): Observable<FoodpandaStore[]> {
    return this.api
      .put<{ items: FoodpandaStore[] }>(`/pos/foodpanda/outlets/${outletId}/store`, body, silent)
      .pipe(map((p) => p.items ?? []));
  }

  foodpandaPayout(body: { received: string; commission: string; reference: string }): Observable<FoodpandaSettings> {
    return this.api.post<FoodpandaSettings>('/pos/foodpanda/payouts', body, silent);
  }

  foodpandaOrders(): Observable<FoodpandaOrder[]> {
    return this.api.list<FoodpandaOrder>('/pos/foodpanda/orders', undefined, silent).pipe(map((p) => p.data));
  }

  decideFoodpanda(id: string, body: FoodpandaDecideBody): Observable<FoodpandaOrder> {
    return this.api.post<FoodpandaOrder>(`/pos/foodpanda/orders/${id}/decide`, body, silent);
  }

  matchFoodpanda(remote_key: string, item_id: string): Observable<unknown> {
    return this.api.post('/pos/foodpanda/match', { remote_key, item_id }, silent);
  }

  foodpandaAction(id: string, action: 'handed-over' | 'seen' | 'send-again'): Observable<FoodpandaOrder> {
    return this.api.post<FoodpandaOrder>(`/pos/foodpanda/orders/${id}/${action}`, {}, silent);
  }

  voidKitchenLine(
    id: string,
    body: { qty: string; reason: string; override_token?: string },
  ): Observable<KitchenTicketLine> {
    return this.api.post<KitchenTicketLine>(`/pos/kitchen-lines/${id}/void`, body, silent);
  }

  discard(id: string): Observable<unknown> {
    return this.api.delete(`/pos/held-carts/${id}`, silent);
  }

  /** The receipt rendered by the templates module (pos_receipt_80 / pos_receipt_58), as HTML. */
  printHtml(body: PrintRequest): Observable<string> {
    return this.api.postText('/print', body);
  }
}
