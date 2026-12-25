import { Injectable, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ProblemDetails, toProblem } from '../core/errors/problem';
import {
  CartCustomer,
  CartLine,
  CartTotals,
  HeldCartBody,
  PayState,
  TenderLine,
  lineDiscount,
  lineQty,
  lineTotal,
  offlineReceiptNo,
  saleBody,
  uuidv7,
  PosMenu,
  OrderInfo,
} from './pos-cart';
import { POS_STORE_FACTORY, PosStore } from './pos-db';
import { LocalReceipt, PosSync, isNetworkProblem } from './pos-sync.service';
import {
  CloseResult,
  Denomination,
  ExchangeResult,
  LookupResult,
  PosApi,
  ReturnRequest,
  SaleResult,
  Shift,
  Terminal,
  Prescription,
} from './pos.api';

const SESSION_KEY = 'erp.pos.session';

/** Terminal and shift last used on this PC, so the register can start without the server. */
interface SavedSession {
  terminal: Terminal;
  shift: Shift | null;
}

/** A held cart, on the server or (while offline) on this PC. */
export interface HeldEntry {
  id: string;
  label: string;
  created_at: string;
  local: boolean;
  cart: HeldCartBody | null;
}

interface LocalHeld {
  id: string;
  label: string;
  created_at: string;
  cart: HeldCartBody;
}

export interface SellRequest {
    lines: CartLine[];
    tenders: TenderLine[];
    customer: CartCustomer | null;
    clientUuid: string;
    totals: CartTotals;
    pay: PayState;
    /** Supervisor approvals by action, after the server asked for them. */
    overrides?: Record<string, string>;
    /** Order type, table and delivery (R3). */
    order?: OrderInfo;
    /** A coupon applied to the bill (R5). */
    couponCode?: string;
    /** Pharmacy: doctor and patient (X5). */
    prescription?: Prescription | null;
    /** Job or reference number (services). */
    notes?: string;
  }

export interface SellOutcome {
  receipt: LocalReceipt;
  /** The server's answer, when the receipt posted online. */
  result: SaleResult | null;
  /** True when the receipt went to the outbox to be sent later. */
  queued: boolean;
}

/**
 * One register: the terminal, its shift, the local store and the item cache. Provided by the POS
 * page, so each visit starts clean. Lookups and sales go online when the server answers and fall
 * back to the local store when it does not.
 */
@Injectable()
export class PosRegister {
  private readonly api = inject(PosApi);
  private readonly sync = inject(PosSync);
  private readonly openStore = inject(POS_STORE_FACTORY);
  private readonly items = new Map<string, LookupResult>();
  private store: PosStore | null = null;

  readonly terminals = signal<Terminal[]>([]);
  readonly terminal = signal<Terminal | null>(null);
  readonly shift = signal<Shift | null>(null);
  readonly starting = signal(true);
  readonly problem = signal<ProblemDetails | null>(null);

  /** Loads the registers; reopens the one used last on this PC (from the saved session when offline). */
  async start(): Promise<void> {
    this.starting.set(true);
    this.problem.set(null);
    const saved = readSession();
    try {
      const list = await firstValueFrom(this.api.terminals());
      this.sync.markOnline();
      this.terminals.set(list.filter((t) => t.is_active));
      const again = saved && this.terminals().find((t) => t.id === saved.terminal.id);
      if (again) await this.choose(again);
    } catch (e: unknown) {
      const p = toProblem(e);
      if (isNetworkProblem(p) && saved) {
        if (p.status === 0) this.sync.markOffline();
        await this.use(saved.terminal, saved.shift);
      } else {
        this.problem.set(p);
      }
    } finally {
      this.starting.set(false);
    }
  }

  /** Opens a register: reads it fresh (its open shift may have changed) and its shift. */
  async choose(t: Terminal): Promise<void> {
    let terminal = t;
    let shift: Shift | null = null;
    try {
      terminal = await firstValueFrom(this.api.terminal(t.id));
      if (terminal.open_shift_id)
        shift = await firstValueFrom(this.api.shift(terminal.open_shift_id));
    } catch (e: unknown) {
      const p = toProblem(e);
      if (!isNetworkProblem(p)) throw p;
      const saved = readSession();
      shift = saved?.terminal.id === t.id ? saved.shift : null;
    }
    await this.use(terminal, shift);
  }

  /** Leaves the register (to pick another). */
  leave(): void {
    this.sync.stop();
    this.terminal.set(null);
    this.shift.set(null);
    this.store = null;
    this.items.clear();
    clearSession();
  }

  async openShift(openingFloat: string, businessDate: string, notes: string): Promise<Shift> {
    const t = this.need();
    const shift = await firstValueFrom(
      this.api.openShift(
        {
          terminal_id: t.id,
          opening_float: openingFloat,
          business_date: businessDate || undefined,
          notes: notes.trim() || undefined,
        },
        uuidv7(),
      ),
    );
    this.shift.set(shift);
    this.terminal.set({ ...t, open_shift_id: shift.id });
    this.save();
    return shift;
  }

  async closeShift(denominations: Denomination[], notes: string): Promise<CloseResult> {
    const t = this.need();
    const shift = this.shift();
    if (!shift) throw new Error('No open shift');
    const res = await firstValueFrom(this.api.closeShift(shift.id, denominations, notes, uuidv7()));
    this.shift.set(null);
    this.terminal.set({ ...t, open_shift_id: null });
    this.save();
    return res;
  }

  /**
   * Finds an item by barcode or code: online from GET /pos/lookup (and remembered), offline from
   * the items this register has already seen. Null when nothing matches.
   */
  async find(code: string): Promise<LookupResult | null> {
    const t = this.need();
    if (this.sync.online()) {
      try {
        const r = await firstValueFrom(this.api.lookup(t.id, code));
        this.sync.markOnline();
        await this.remember(code, r);
        return r;
      } catch (e: unknown) {
        const p = toProblem(e);
        if (p.status === 404) return null;
        if (!isNetworkProblem(p)) throw p;
        if (p.status === 0) this.sync.markOffline();
      }
    }
    return this.items.get(code) ?? (await this.store?.get<LookupResult>('catalog', code)) ?? null;
  }

  private async remember(code: string, r: LookupResult): Promise<void> {
    for (const k of new Set([code, r.barcode, r.code].filter(Boolean))) {
      this.items.set(k, r);
      await this.store?.put('catalog', k, r);
    }
  }

  /** Menu choices (R1): fetched when online and kept for offline use. */
  async menu(): Promise<PosMenu | null> {
    try {
      const m = await firstValueFrom(this.api.menu());
      await this.store?.put('meta', 'menu', m);
      return m;
    } catch {
      return (await this.store?.get<PosMenu>('meta', 'menu')) ?? null;
    }
  }

  /** Customers picked before, for choosing one offline. */
  async rememberCustomer(c: CartCustomer): Promise<void> {
    await this.store?.put('customers', c.id, c);
  }

  async localCustomers(q: string): Promise<CartCustomer[]> {
    const all = (await this.store?.all<CartCustomer>('customers')) ?? [];
    const needle = q.trim().toLowerCase();
    return all
      .filter(
        (c) =>
          !needle ||
          c.name.toLowerCase().includes(needle) ||
          c.code.toLowerCase().includes(needle) ||
          (c.phone ?? '').includes(needle),
      )
      .slice(0, 20);
  }

  /**
   * Rings up a sale. Online it posts at once (POST /pos/sales; the server posts a client_uuid once);
   * when the server cannot be reached it goes to the outbox with its offline time, and the server
   * posts it as rung up when it arrives (rule breaks go to its review queue). A refusal (4xx) is
   * thrown as a ProblemDetails and nothing is kept.
   */
  async sell(o: SellRequest): Promise<SellOutcome> {
    const { t, shift, at, local, base } = await this.draft(o);
    if (this.sync.online()) {
      try {
        const overrides = o.overrides && Object.keys(o.overrides).length ? o.overrides : undefined;
        const res = await firstValueFrom(this.api.sell({ ...saleBody(base), overrides }, uuidv7()));
        this.sync.markOnline();
        const receipt: LocalReceipt = {
          ...local,
          doc_no: res.doc_no,
          invoice_id: res.id,
          total: res.total,
          change: res.change_due,
          status: 'posted',
        };
        await this.store?.put('receipts', receipt.client_uuid, receipt);
        return { receipt, result: res, queued: false };
      } catch (e: unknown) {
        const p = toProblem(e);
        if (!isNetworkProblem(p)) throw p;
        if (p.status === 0) this.sync.markOffline();
      }
    }
    await this.sync.queue(
      {
        client_uuid: o.clientUuid,
        local_no: local.local_no,
        terminal_id: t.id,
        shift_id: shift.id,
        body: saleBody({ ...base, offlineAt: at }),
        total: local.total,
        queued_at: at,
        status: 'waiting',
        error: null,
        attempts: 0,
      },
      local,
    );
    return { receipt: local, result: null, queued: true };
  }

  /**
   * An exchange: the goods in `back` come back and the cart leaves, in one document pair. Needs the
   * server. `o.tenders` pays only what the credit does not cover.
   */
  async exchange(back: ReturnRequest, o: SellRequest, payOut: 'cash' | 'store_credit'): Promise<{ receipt: LocalReceipt; result: ExchangeResult }> {
    const { shift, local, base } = await this.draft(o);
    const result = await firstValueFrom(
      this.api.exchange(
        { shift_id: shift.id, return: back, sale: { ...saleBody(base), overrides: o.overrides }, refund_method: payOut },
        uuidv7(),
      ),
    );
    const receipt: LocalReceipt = {
      ...local,
      doc_no: result.sale?.doc_no ?? null,
      invoice_id: result.sale?.id ?? null,
      total: result.sale?.total ?? local.total,
      change: result.sale?.change_due ?? '0',
      status: 'posted',
    };
    await this.store?.put('receipts', receipt.client_uuid, receipt);
    return { receipt, result };
  }

  /** The receipt as this register keeps it, and the parts of the request every sale shares. */
  private async draft(o: SellRequest) {
    const t = this.need();
    const shift = this.shift();
    if (!shift) throw new Error('No open shift');
    const at = new Date().toISOString();
    const local: LocalReceipt = {
      client_uuid: o.clientUuid,
      local_no: await this.nextLocalNo(t, shift),
      doc_no: null,
      invoice_id: null,
      shift_id: shift.id,
      at,
      customer: o.customer?.name ?? null,
      lines: o.lines.map((l, i) => ({
        line_no: i + 1,
        item_id: l.item_id,
        name: l.promo_name ? `${l.name} · ${l.promo_name}` : l.name,
        qty: lineQty(l),
        uom: l.uom,
        price: l.price,
        discount: l.amount ? '0' : lineDiscount(l),
        total: lineTotal(l),
      })),
      tenders: o.tenders,
      subtotal: o.totals.subtotal,
      discount: o.totals.discount,
      total: o.totals.total,
      change: o.pay.change,
      status: 'waiting',
    };
    const base = {
      shiftId: shift.id,
      lines: o.lines,
      tenders: o.tenders,
      customer: o.customer,
      clientUuid: o.clientUuid,
      order: o.order,
      couponCode: o.couponCode,
      prescription: o.prescription,
      notes: o.notes,
    };
    return { t, shift, at, local, base };
  }

  /** Receipts of the open shift on this register, newest first. */
  async receipts(): Promise<LocalReceipt[]> {
    const shift = this.shift();
    const all = (await this.store?.all<LocalReceipt>('receipts')) ?? [];
    return all
      .filter((r) => !shift || r.shift_id === shift.id)
      .sort((a, b) => b.at.localeCompare(a.at));
  }

  async receiptByNo(no: string): Promise<LocalReceipt | null> {
    const n = no.trim();
    const all = (await this.store?.all<LocalReceipt>('receipts')) ?? [];
    return all.find((r) => r.doc_no === n || r.local_no === n) ?? null;
  }

  async markVoid(r: LocalReceipt): Promise<void> {
    await this.store?.put('receipts', r.client_uuid, { ...r, status: 'void' });
  }

  /** Holds a cart: on the server when it answers, else on this PC. */
  async hold(label: string, cart: HeldCartBody, tableId?: string): Promise<HeldEntry> {
    const t = this.need();
    const shift = this.shift();
    if (this.sync.online()) {
      try {
        const h = await firstValueFrom(
          this.api.hold(
            {
              terminal_id: t.id,
              shift_id: shift?.id,
              customer_id: cart.customer?.id,
              table_id: tableId,
              label,
              cart,
            },
            uuidv7(),
          ),
        );
        return { id: h.id, label: h.label, created_at: h.created_at, local: false, cart };
      } catch (e: unknown) {
        const p = toProblem(e);
        if (!isNetworkProblem(p) || tableId) throw p; // a table order lives on the server only
        if (p.status === 0) this.sync.markOffline();
      }
    }
    const entry: LocalHeld = { id: uuidv7(), label, created_at: new Date().toISOString(), cart };
    await this.store?.put('held', entry.id, entry);
    return { ...entry, local: true };
  }

  /** Held carts of this register: the server's (when online) and this PC's. */
  async heldCarts(): Promise<HeldEntry[]> {
    const t = this.need();
    const local = ((await this.store?.all<LocalHeld>('held')) ?? []).map((h) => ({
      ...h,
      local: true,
    }));
    let server: HeldEntry[] = [];
    if (this.sync.online()) {
      try {
        const list = await firstValueFrom(this.api.held(t.id));
        server = list
          .filter((h) => h.status === 'held' || !h.status)
          .map((h) => ({
            id: h.id,
            label: h.label,
            created_at: h.created_at,
            local: false,
            cart: asCart(h.cart),
          }));
      } catch (e: unknown) {
        const p = toProblem(e);
        if (!isNetworkProblem(p)) throw p;
        if (p.status === 0) this.sync.markOffline();
      }
    }
    return [...server, ...local].sort((a, b) => b.created_at.localeCompare(a.created_at));
  }

  /** Takes a held cart back to the register; it is no longer held. */
  /** Opens a table's order (its held cart) at this register. */
  async resumeTable(cartId: string): Promise<HeldCartBody | null> {
    return asCart((await firstValueFrom(this.api.resume(cartId))).cart);
  }

  async resume(h: HeldEntry): Promise<HeldCartBody | null> {
    if (h.local) {
      const entry = await this.store?.get<LocalHeld>('held', h.id);
      await this.store?.delete('held', h.id);
      return entry?.cart ?? null;
    }
    const res = await firstValueFrom(this.api.resume(h.id));
    return asCart(res.cart) ?? h.cart;
  }

  async discardHeld(h: HeldEntry): Promise<void> {
    if (h.local) await this.store?.delete('held', h.id);
    else await firstValueFrom(this.api.discard(h.id));
  }

  private async nextLocalNo(t: Terminal, shift: Shift): Promise<string> {
    const key = `seq:${shift.id}`;
    const seq = ((await this.store?.get<number>('meta', key)) ?? 0) + 1;
    await this.store?.put('meta', key, seq);
    return offlineReceiptNo(t.code, shift.shift_no, seq);
  }

  private async use(terminal: Terminal, shift: Shift | null): Promise<void> {
    this.store = this.openStore(terminal.id);
    this.terminal.set(terminal);
    this.shift.set(shift && shift.status === 'open' ? shift : null);
    this.save();
    await this.sync.attach(this.store, terminal.id);
  }

  private save(): void {
    const terminal = this.terminal();
    if (!terminal) return;
    try {
      localStorage.setItem(
        SESSION_KEY,
        JSON.stringify({ terminal, shift: this.shift() } satisfies SavedSession),
      );
    } catch {
      // Storage blocked: the register needs the server to start.
    }
  }

  private need(): Terminal {
    const t = this.terminal();
    if (!t) throw new Error('No register is open');
    return t;
  }
}

function readSession(): SavedSession | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    const s = raw ? (JSON.parse(raw) as SavedSession) : null;
    return s?.terminal?.id ? s : null;
  } catch {
    return null;
  }
}

function clearSession(): void {
  try {
    localStorage.removeItem(SESSION_KEY);
  } catch {
    // Storage blocked.
  }
}

/** A held cart's json as this register saved it; null when it was saved by something else. */
function asCart(v: unknown): HeldCartBody | null {
  const c = v as HeldCartBody | null;
  return c && Array.isArray(c.lines) ? { ...c, customer: c.customer ?? null } : null;
}
