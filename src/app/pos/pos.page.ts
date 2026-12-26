import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  computed,
  effect,
  untracked,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { Router } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { Observable, firstValueFrom, from, map, of, tap } from 'rxjs';
import { AuthStore } from '../core/auth/auth.store';
import { SupervisorService, overrideAsked } from '../core/auth/supervisor.service';
import { ProblemDetails, toProblem } from '../core/errors/problem';
import { LANGUAGES, LangId } from '../core/i18n/languages';
import { LanguageService } from '../core/i18n/language.service';
import { ShortcutService } from '../core/shortcuts/shortcut.service';
import { ItemRef, LookupApi, PartyRef, itemDetail, itemLabel } from '../shared/data/lookup.api';
import { AutocompleteComponent } from '../shared/ui/autocomplete';
import { DecimalInputComponent } from '../shared/ui/inputs';
import { IconComponent } from '../shared/ui/icon';
import { ProblemNoteComponent } from '../shared/ui/problem-note';
import { SupervisorPinComponent } from '../shared/ui/supervisor-pin';
import { dec, formatMoney, formatQty, toFixed, toMoneyString } from '../shared/util/decimal';
import {
  CartCustomer,
  CartLine,
  TenderLine,
  addToCart,
  bumpQty,
  cartTotals,
  discountPct,
  discountWithinLimit,
  lineGross,
  lineDiscount,
  lineQty,
  promoKey,
  promoQuoteLines,
  withPromos,
  lineTotal,
  parseScan,
  payState,
  rekey,
  setLine,
  NEAR_EXPIRY_DAYS,
  daysToExpiry,
  lineLot,
  uuidv7,
  weighable,
  kitchenLines,
  markSent,
  withServiceCharge,
  serialsMissing,
  MenuGroup,
  PosMenu,
  choiceProblem,
  dealOpen,
  dropChoice,
  startChoices,
  timesPicked,
  lineChoices,
  lineFromLookup,
  menuGroupsFor,
  toggleChoice,
  unitPrice,
  withChoices,
  withDeliveryCharge,
  OrderInfo,
  withKot,
  kotToVoid,
  withoutRefused,
  afterKotVoid,
  billBase,
  billDiscountAmount,
  spreadDiscount,
  equalShares,
  rxNeed,
  rxProblem,
} from './pos-cart';
import {
  PosDeliveryBoardComponent,
  PosDeliveryFormComponent,
  PosMenuGridComponent,
} from './pos-delivery';
import { PosModalComponent } from './pos-modal';
import {
  PosCashComponent,
  PosHeldComponent,
  PosReceiptsComponent,
  PosReturnComponent,
  PosSyncPanelComponent,
} from './pos-panels';
import { PosPayComponent } from './pos-pay';
import {
  Paper,
  PosPrinter,
  ReceiptLabels,
  kotHtml,
  offlineReceiptHtml,
  paperOf,
  savePaper,
} from './pos-printer';
import { HeldEntry, PosRegister, SellRequest } from './pos-register.service';
import { PosCloseShiftComponent, PosShiftReportComponent } from './pos-shift';
import { PosOpenShiftComponent, PosTerminalPickComponent } from './pos-setup';
import { LocalReceipt, OutboxEntry, PosSync } from './pos-sync.service';
import {
  CashKind,
  Delivery,
  Prescription,
  Substitute,
  DeliveryInput,
  DeliveryZone,
  Denomination,
  GiftCard,
  LookupResult,
  PosAccessory,
  OrderType,
  POS_PERMS,
  PosApi,
  PosTable,
  OrderBoard,
  ReturnRequest,
  Rider,
  ShiftReport,
  Terminal,
} from './pos.api';
import { PosFoodpandaComponent, foodpandaCount, groupFoodpanda } from './pos-foodpanda';
import { PosOrderBoardComponent, PosReasonComponent, groupOrders } from './pos-orders';

type Modal =
  | 'rx'
  | 'pricecheck'
  | 'giftcard'
  | 'choices'
  | 'tables'
  | 'orders'
  | 'delivery'
  | 'deliveries'
  | 'bill'
  | 'split'
  | 'pay'
  | 'held'
  | 'hold'
  | 'customer'
  | 'search'
  | 'discount'
  | 'qty'
  | 'receipts'
  | 'return'
  | 'cash'
  | 'report'
  | 'close'
  | 'sync';

interface Message {
  tone: 'info' | 'success' | 'warning' | 'danger';
  key: string;
  params?: Record<string, unknown>;
}

const VIEW_KEY = 'erp.pos.view';
const AUTOPRINT_KEY = 'erp.pos.autoprint';
/** The service item a table's service charge is billed as (made by Settings → Registers). */
export const SERVICE_CHARGE_CODE = 'SERVICE-CHARGE';

/**
 * The register (docs/10, docs/18 §8.6). Keyboard first, the cursor always back in the scan box.
 *
 * Keys follow docs/18 §4 (docs/10 §1 lists an older set): F1 new sale, F3 search item, F4 customer,
 * F6 hold, F7 recall, F8 discount, F9 quantity, F10 pay, F12 exact cash and finish; in the pay
 * dialog F1–F4 fill cash/card/bank/wallet and Enter completes. Alt+R return, Alt+V receipts and
 * voids, Alt+M cash in/out/drop, Alt+X X report, Alt+S sync. In an empty scan box: + and − change
 * the selected line's quantity, Delete removes it, arrows move the selection. "3*code" sells 3.
 */
@Component({
  selector: 'erp-pos-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [PosRegister, PosSync],
  imports: [
    TranslocoPipe,
    DatePipe,
    NgTemplateOutlet,
    AutocompleteComponent,
    DecimalInputComponent,
    ProblemNoteComponent,
    SupervisorPinComponent,
    PosModalComponent,
    PosTerminalPickComponent,
    PosOpenShiftComponent,
    PosPayComponent,
    PosHeldComponent,
    PosCashComponent,
    PosReceiptsComponent,
    PosReturnComponent,
    PosSyncPanelComponent,
    PosCloseShiftComponent,
    PosShiftReportComponent,
    PosDeliveryFormComponent,
    PosDeliveryBoardComponent,
    PosMenuGridComponent,
    PosOrderBoardComponent,
    PosFoodpandaComponent,
    PosReasonComponent,
    IconComponent,
  ],
  templateUrl: './pos.page.html',
  styleUrl: './pos.page.css',
})
export class PosPage {
  protected readonly reg = inject(PosRegister);
  protected readonly sync = inject(PosSync);
  private readonly api = inject(PosApi);
  private readonly auth = inject(AuthStore);
  protected readonly supervisor = inject(SupervisorService);
  private readonly printer = inject(PosPrinter);
  private readonly i18n = inject(TranslocoService);
  private readonly lookups = inject(LookupApi);
  protected readonly language = inject(LanguageService);
  private readonly router = inject(Router);

  protected readonly languages = LANGUAGES;
  private readonly scanEl = viewChild<ElementRef<HTMLInputElement>>('scan');

  // Cart
  protected readonly lines = signal<CartLine[]>([]);
  protected readonly selectedKey = signal<number | null>(null);
  protected readonly customer = signal<CartCustomer | null>(null);
  protected readonly clientUuid = signal(uuidv7());
  protected readonly totals = computed(() => cartTotals(this.lines()));
  protected readonly selected = computed(
    () => this.lines().find((l) => l.key === this.selectedKey()) ?? this.lines().at(-1) ?? null,
  );
  protected readonly scanText = signal('');

  // Screen state
  protected readonly modal = signal<Modal | null>(null);
  protected readonly busy = signal(false);
  protected readonly problem = signal<ProblemDetails | null>(null);
  protected readonly message = signal<Message | null>(null);
  protected readonly last = signal<{ receipt: LocalReceipt; queued: boolean } | null>(null);
  protected readonly confirmClear = signal(false);
  protected readonly held = signal<HeldEntry[]>([]);
  protected readonly receipts = signal<LocalReceipt[]>([]);
  protected readonly outbox = signal<OutboxEntry[]>([]);
  protected readonly report = signal<{ kind: 'x' | 'z'; data: ShiftReport } | null>(null);
  protected readonly returnReceipt = signal<LocalReceipt | null>(null);
  protected readonly paper = signal<Paper>('thermal80');
  protected readonly autoPrint = signal(readAutoPrint());

  // Dialog inputs
  protected readonly holdLabel = signal('');
  protected readonly discountValue = signal('');
  protected readonly discountMode = signal<'amount' | 'pct'>('amount');
  protected readonly qtyValue = signal('');
  protected readonly byAmount = signal(false);
  /** Count-and-weight items: kg on the scale and the price per kg (empty weight = sold by count). */
  protected readonly weightValue = signal('');
  protected readonly kgPriceValue = signal('');
  protected readonly weighable = weighable;
  protected readonly lineLot = lineLot;
  /** Batch chosen in the quantity dialog ('' = first to expire). */
  protected readonly lotValue = signal('');
  /** Serial items: the IMEIs typed or scanned in the quantity dialog. */
  protected readonly serialValue = signal('');
  protected readonly serialsMissing = serialsMissing;
  protected readonly nearExpiry = NEAR_EXPIRY_DAYS;
  // Restaurant (ADR-0035): the company has dining tables, so the register works by table.
  protected readonly tables = signal<PosTable[]>([]);
  protected readonly table = signal<PosTable | null>(null);
  protected readonly covers = signal('');
  private kots = 0;
  private serviceItem: LookupResult | null = null;
  protected readonly unsent = computed(() => kitchenLines(this.lines()).length);
  /** Floors: the tables' areas, shown as tabs ('' = every table). */
  protected readonly floor = signal('');
  protected readonly floors = computed(() =>
    [
      ...new Set(
        this.tables()
          .map((t) => t.area)
          .filter(Boolean),
      ),
    ].sort(),
  );
  protected readonly floorTables = computed(() =>
    this.floor() ? this.tables().filter((t) => t.area === this.floor()) : this.tables(),
  );
  // Order types and delivery (R3, ADR-0040).
  protected readonly canDelivery = computed(
    () => this.auth.can('pos.delivery.view') || this.auth.can('pos.delivery.dispatch'),
  );
  /** The kitchen's side of the orders, read every few seconds while a restaurant sells. */
  protected readonly board = signal<OrderBoard>({ tickets: [], sold_out: [], void_reasons: [], reject_reasons: [] });
  protected readonly canKitchen = computed(() => this.auth.can('pos.kitchen.send'));
  protected readonly canSoldOut = computed(() => this.auth.can('pos.kitchen.sold_out') && this.tables().length > 0);
  protected readonly foodpanda = computed(() => this.board().foodpanda ?? []);
  /** Its own kitchen's tickets; a Foodpanda order is shown as one whole. */
  protected readonly kitchenTickets = computed(() => this.board().tickets.filter((t) => (t.order_type as string) !== 'foodpanda'));
  protected readonly orderCount = computed(() => {
    const g = groupOrders(this.kitchenTickets());
    return g.waiting.length + g.refused.length + g.ready.length + foodpandaCount(this.foodpanda());
  });
  /** The table whose order is being moved, in the tables dialog. */
  protected readonly movingTable = signal<PosTable | null>(null);
  /** Asks why a dish is taken back; the answer goes to the kitchen's log. */
  protected readonly voidAsk = signal<{ item: string; answer: (reason: string) => void } | null>(null);
  protected readonly canDispatch = computed(() => this.auth.can('pos.delivery.dispatch'));
  /** A restaurant till asks how each order is served. */
  protected readonly usesOrderTypes = computed(
    () => this.tables().length > 0 || this.canDelivery(),
  );
  protected readonly orderType = signal<OrderType>('takeaway');
  protected readonly delivery = signal<DeliveryInput | null>(null);
  protected readonly zones = signal<DeliveryZone[]>([]);
  protected readonly riders = signal<Rider[]>([]);
  private zoneItem: LookupResult | null = null;
  protected readonly dealIds = computed(() => Object.keys(this.menu()?.deals ?? {}));
  /** Items beside the cart, or the cart alone and wide (shops that only scan). Kept on this PC. */
  protected readonly view = signal<'items' | 'cart'>(localStorage.getItem(VIEW_KEY) === 'cart' ? 'cart' : 'items');
  protected readonly counts = computed(() => {
    const n: Record<string, string> = {};
    for (const l of this.lines()) n[l.item_id] = dec(n[l.item_id] || '0').plus(lineQty(l)).toString();
    return n;
  });
  protected readonly chargeItems = computed(() => this.zones().map((z) => z.item_id));
  // Bill discount, coupon and split bill (R5, ADR-0042).
  protected readonly billDisc = signal<{
    kind: 'amount' | 'pct';
    value: string;
    coupon?: string;
  } | null>(null);
  protected readonly billKind = signal<'amount' | 'pct'>('pct');
  protected readonly billValue = signal('');
  protected readonly couponText = signal('');
  protected readonly splitParts = signal(0);
  protected readonly splitN = signal('2');
  protected readonly splitPick = signal<number[]>([]);
  protected readonly billPreview = computed(() =>
    billDiscountAmount(this.lines(), this.billKind(), this.billValue()),
  );
  protected readonly shares = computed(() => equalShares(this.totals().total, this.splitParts()));
  protected readonly deliveryZone = computed(
    () => this.zones().find((z) => z.id === this.delivery()?.zone_id) ?? null,
  );
  // Menu choices (R1, ADR-0038): sizes, toppings and add-ons asked when a dish is rung up.
  protected readonly menu = signal<PosMenu | null>(null);
  protected readonly choiceGroups = signal<MenuGroup[]>([]);
  protected readonly chosen = signal<string[]>([]);
  protected readonly choiceNote = signal('');
  protected readonly choiceError = signal<{ key: string; params: Record<string, unknown> } | null>(
    null,
  );
  /** The line the dialog is for, and whether it was just added (closing the dialog then takes it off). */
  private choiceFor: { key: number; fresh: boolean } | null = null;
  protected readonly lineChoices = lineChoices;
  protected readonly unitPrice = unitPrice;
  protected readonly lineDiscount = lineDiscount;
  /** Promotions (X1, ADR-0047): the cart the last quote was for; a quote for an older cart is dropped. */
  /** Promotions limited to customer groups (X2) depend on the customer too. */
  private readonly promoCart = computed(() => promoKey(this.lines()) + (this.customer()?.id ?? ''));
  private promoTimer: ReturnType<typeof setTimeout> | undefined;
  protected readonly canChoose = computed(() => {
    const l = this.selected();
    return (
      !!l &&
      !l.amount &&
      !dec(l.sent || '0').gt(0) &&
      menuGroupsFor(this.menu(), l.item_id).length > 0
    );
  });

  protected expiresIn(l: CartLine): number | null {
    return daysToExpiry(l, new Date().toISOString().slice(0, 10));
  }

  // Permissions (the server checks them again)
  protected readonly canOpenShift = computed(() => this.auth.can(POS_PERMS.openShift));
  protected readonly canClose = computed(() => this.auth.can(POS_PERMS.closeShift));
  protected readonly canX = computed(
    () => this.auth.can(POS_PERMS.viewShift) || this.auth.can(POS_PERMS.closeShift),
  );
  protected readonly canCash = computed(() => this.auth.can(POS_PERMS.cash));
  protected readonly canReturn = computed(() => this.auth.can(POS_PERMS.return));
  protected readonly canVoid = computed(() => this.auth.can(POS_PERMS.void));
  private readonly canDiscountOver = computed(() => this.auth.can('pos.discount.override'));

  protected readonly userName = computed(() => this.auth.me()?.user.full_name ?? '');
  protected readonly status = computed(() => {
    const n = this.sync.waiting();
    if (!this.sync.online())
      return { key: 'pos.status.offline', params: { count: n }, tone: 'offline' };
    return n > 0
      ? { key: 'pos.status.onlineWaiting', params: { count: n }, tone: 'waiting' }
      : { key: 'pos.status.online', params: {}, tone: 'online' };
  });
  protected readonly maxDiscount = computed(
    () => this.reg.terminal()?.max_line_discount_pct ?? null,
  );

  protected readonly itemLabel = itemLabel;
  protected readonly itemDetail = itemDetail;
  protected readonly customerLabel = (c: unknown): string => (c as CartCustomer)?.name ?? '';
  protected readonly customerDetail = (c: unknown): string => {
    const x = c as CartCustomer;
    return x ? [x.code, x.phone].filter(Boolean).join(' · ') : '';
  };

  constructor() {
    void this.reg.start();
    const poll = setInterval(() => void this.loadBoard(), 8000);
    inject(DestroyRef).onDestroy(() => clearInterval(poll));
    effect(() => this.paper.set(paperOf(this.reg.terminal()?.printer)));
    // The cursor goes back to the scan box whenever no dialog is open.
    effect(() => {
      if (!this.modal() && !this.supervisor.pending() && this.reg.shift())
        queueMicrotask(() => this.focusScan());
    });
    // A named customer's points, for the pay dialog.
    effect(() => {
      const c = this.customer();
      this.pointsWorth.set(null);
      if (c?.id)
        untracked(() =>
          this.api
            .loyaltyAccount(c.id)
            .subscribe({ next: (a) => this.pointsWorth.set(a.value), error: () => undefined }),
        );
    });
    // Promotions follow the cart: ask the server again a moment after it changes (online only).
    effect(() => {
      const key = this.promoCart();
      clearTimeout(this.promoTimer);
      const lines = untracked(() => this.lines());
      if (!lines.length || !this.reg.shift()) return;
      this.promoTimer = setTimeout(() => {
        this.api.quotePromotions(promoQuoteLines(lines), untracked(() => this.customer()?.id)).subscribe({
          next: (q) => {
            if (untracked(() => this.promoCart()) === key)
              this.lines.set(
                withPromos(
                  untracked(() => this.lines()),
                  q,
                ),
              );
          },
          error: () => undefined, // offline: the lines keep what they had; the receipt syncs as rung up
        });
      }, 250);
    });
    effect(() => {
      if (this.reg.shift()?.id) {
        void this.loadTables().then(() => this.loadBoard());
        void this.loadDelivery();
        void this.reg.menu().then((m) => this.menu.set(m));
      }
    });
    const ignoreWhilePin = (fn: () => void) => () => {
      if (!this.supervisor.pending()) fn();
    };
    inject(ShortcutService).registerFor(inject(DestroyRef), [
      { combo: 'f1', description: 'New sale', handler: ignoreWhilePin(() => this.newSale()) },
      {
        combo: 'f3',
        description: 'Search item',
        handler: ignoreWhilePin(() => this.openIfSelling('search')),
      },
      {
        combo: 'f4',
        description: 'Customer',
        handler: ignoreWhilePin(() => this.openIfSelling('customer')),
      },
      { combo: 'f6', description: 'Hold cart', handler: ignoreWhilePin(() => this.askHold()) },
      {
        combo: 'f7',
        description: 'Recall cart',
        handler: ignoreWhilePin(() => void this.openHeld()),
      },
      { combo: 'f8', description: 'Discount', handler: ignoreWhilePin(() => this.openDiscount()) },
      { combo: 'f9', description: 'Quantity', handler: ignoreWhilePin(() => this.openQty()) },
      { combo: 'f10', description: 'Pay', handler: ignoreWhilePin(() => this.openPay()) },
      {
        combo: 'f12',
        description: 'Exact cash and finish',
        handler: ignoreWhilePin(() => void this.exactCash()),
      },
      {
        combo: 'alt+c',
        description: 'Menu choices',
        handler: ignoreWhilePin(() => this.openChoices()),
      },
      {
        combo: 'alt+t',
        description: 'Tables',
        handler: ignoreWhilePin(() => void this.openTables()),
      },
      {
        combo: 'alt+d',
        description: 'Deliveries',
        handler: ignoreWhilePin(() => this.openIfShift('deliveries')),
      },
      {
        combo: 'alt+g',
        description: 'Menu grid',
        handler: ignoreWhilePin(() => {
          if (!this.modal()) this.setView(this.view() === 'items' ? 'cart' : 'items');
        }),
      },
      {
        combo: 'alt+b',
        description: 'Bill discount or coupon',
        handler: ignoreWhilePin(() => this.openBill()),
      },
      {
        combo: 'alt+l',
        description: 'Split bill',
        handler: ignoreWhilePin(() => this.openSplit()),
      },
      {
        combo: 'alt+p',
        description: 'Print the bill (guest check)',
        handler: ignoreWhilePin(() => void this.printBill()),
      },
      {
        combo: 'alt+k',
        description: 'Send to kitchen',
        handler: ignoreWhilePin(() => void this.sendToKitchen()),
      },
      { combo: 'alt+r', description: 'Return', handler: ignoreWhilePin(() => this.openReturn()) },
      {
        combo: 'alt+q',
        description: 'Price check',
        handler: ignoreWhilePin(() => this.openPriceCheck()),
      },
      {
        combo: 'alt+i',
        description: 'Prescription',
        handler: ignoreWhilePin(() => {
          if (this.rxNeed() !== 'none') this.openRx();
        }),
      },
      {
        combo: 'alt+u',
        description: 'Gift card',
        handler: ignoreWhilePin(() => this.openGiftCard()),
      },
      {
        combo: 'alt+v',
        description: 'Receipts and voids',
        handler: ignoreWhilePin(() => void this.openReceipts()),
      },
      {
        combo: 'alt+m',
        description: 'Cash in / out / drop',
        handler: ignoreWhilePin(() => this.openIfShift('cash')),
      },
      {
        combo: 'alt+x',
        description: 'X report',
        handler: ignoreWhilePin(() => void this.xReport()),
      },
      { combo: 'alt+s', description: 'Sync', handler: ignoreWhilePin(() => void this.openSync()) },
      {
        combo: 'escape',
        description: 'Close dialog',
        handler: ignoreWhilePin(() => this.escape()),
      },
    ]);
  }

  // ---------- formatting ----------

  protected money(v: string | null | undefined): string {
    return formatMoney(v ?? '0');
  }

  protected qty(l: CartLine): string {
    return formatQty(lineQty(l));
  }

  protected lineTotal(l: CartLine): string {
    return lineTotal(l);
  }

  protected gross(l: CartLine): string {
    return lineGross(l);
  }

  protected overLimit(l: CartLine): boolean {
    return (
      dec(l.discount).gt(0) &&
      !l.amount &&
      !this.canDiscountOver() &&
      !discountWithinLimit(l, l.discount, this.maxDiscount())
    );
  }

  // ---------- register and shift ----------

  protected async chooseTerminal(t: Terminal): Promise<void> {
    await this.guard(() => this.reg.choose(t));
  }

  protected async openShift(v: { float: string; date: string; notes: string }): Promise<void> {
    await this.guard(async () => {
      await this.reg.openShift(v.float, v.date, v.notes);
      this.report.set(null);
      this.modal.set(null);
    });
  }

  protected leaveRegister(): void {
    this.reg.leave();
    this.resetCart();
    if (this.reg.terminals().length === 0) void this.reg.start();
  }

  protected exit(): void {
    void this.router.navigate(['/home']);
  }

  protected setLang(id: string): void {
    this.language.use(id as LangId);
  }

  protected setPaper(p: string): void {
    const paper: Paper = p === 'thermal58' ? 'thermal58' : 'thermal80';
    this.paper.set(paper);
    savePaper(paper);
  }

  protected toggleAutoPrint(): void {
    this.autoPrint.update((v) => !v);
    try {
      localStorage.setItem(AUTOPRINT_KEY, this.autoPrint() ? '1' : '0');
    } catch {
      // Storage blocked.
    }
  }

  // ---------- scanning ----------

  protected focusScan(): void {
    this.scanEl()?.nativeElement.focus();
  }

  /** Keeps the cursor in the scan box: after a click on a button or the page, it comes back. */
  protected onScanBlur(): void {
    setTimeout(() => {
      if (this.modal() || this.supervisor.pending()) return;
      const a = document.activeElement;
      if (
        !a ||
        a === document.body ||
        a.tagName === 'BUTTON' ||
        a.tagName === 'TR' ||
        a.tagName === 'TD'
      )
        this.focusScan();
    });
  }

  protected onScanKey(e: KeyboardEvent): void {
    const empty = this.scanText().trim() === '';
    if (e.key === 'Enter') {
      e.preventDefault();
      void this.scan(this.scanText());
      return;
    }
    if (!empty) return;
    const sel = this.selected();
    if (e.key === '+' && sel) {
      e.preventDefault();
      this.lines.set(bumpQty(this.lines(), sel.key, 1));
    } else if (e.key === '-' && sel) {
      e.preventDefault();
      void this.bump(sel.key, -1);
    } else if (e.key === 'Delete' && sel) {
      e.preventDefault();
      void this.removeLine(sel.key);
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      this.moveSelection(e.key === 'ArrowUp' ? -1 : 1);
    }
  }

  async scan(raw: string): Promise<void> {
    const text = raw.trim();
    this.scanText.set('');
    if (!text || !this.reg.shift()) return;
    const { qty, code } = parseScan(text);
    this.problem.set(null);
    try {
      const item = await this.reg.find(code);
      if (!item) {
        beep();
        this.message.set({
          tone: 'danger',
          key: this.sync.online() ? 'pos.unknownCode' : 'pos.unknownCodeOffline',
          params: { code },
        });
        return;
      }
      if (item.variants?.length) {
        // A style with sizes and colours: ask which one instead of selling the style itself.
        this.pick.set({ item: item.name, items: item.variants });
        this.message.set(null);
        return;
      }
      this.pick.set(null);
      this.add(item, qty);
    } catch (e: unknown) {
      this.problem.set(toProblem(e));
    }
  }

  /** Sizes and colours of the style just scanned (phase P); choosing one scans its own code. */
  protected readonly pick = signal<{ item: string; items: PosAccessory[] } | null>(null);
  /** Job or reference number of a bill with a service on it (phase P); saved as the receipt's note. */
  protected readonly jobRef = signal('');
  protected readonly hasService = computed(() => this.lines().some((l) => l.service_item));

  /** Accessories of the last item that had some (X7), less those already on the bill; none on an empty bill. */
  private readonly suggest = signal<{ item: string; items: PosAccessory[] } | null>(null);
  protected readonly suggestions = computed(() => {
    const s = this.suggest();
    const lines = this.lines();
    if (!s || lines.length === 0) return [];
    return s.items.filter((a) => !lines.some((l) => l.item_id === a.id));
  });
  protected readonly suggestFor = computed(() => this.suggest()?.item ?? '');

  /** Adds a suggested accessory as if its code were scanned. */
  protected addAccessory(a: PosAccessory): void {
    void this.scan(a.code);
  }

  private add(item: Parameters<typeof addToCart>[1], qty = '1'): void {
    if (this.last()) this.last.set(null);
    const deal = this.menu()?.deals?.[item.item_id];
    if (deal && !dealOpen(deal)) {
      this.message.set({ tone: 'warning', key: 'pos.deals.closed', params: { item: item.name } });
      return;
    }
    const groups = menuGroupsFor(this.menu(), item.item_id);
    if (groups.length) {
      // A dish with choices is always its own line, and the choices are asked at once.
      const line = lineFromLookup(item, qty);
      this.lines.set([...this.lines(), line]);
      this.selectedKey.set(line.key);
      this.message.set(null);
      this.confirmClear.set(false);
      this.askChoices(line.key, groups, [], '', true);
      return;
    }
    const { lines, key } = addToCart(this.lines(), item, qty);
    this.lines.set(lines);
    if (item.accessories?.length) this.suggest.set({ item: item.name, items: item.accessories });
    this.selectedKey.set(key);
    this.message.set(null);
    this.confirmClear.set(false);
  }

  // ---------- menu choices ----------

  private askChoices(
    key: number,
    groups: MenuGroup[],
    chosen: string[],
    note: string,
    fresh: boolean,
  ): void {
    this.choiceFor = { key, fresh };
    this.choiceGroups.set(groups);
    // What needs no thought is filled in (Regular; a deal's only side), so a plain order is one tap.
    this.chosen.set(fresh ? startChoices(groups) : [...chosen]);
    this.choiceNote.set(note);
    this.choiceError.set(null);
    this.modal.set('choices');
  }

  /** Alt+C: change the choices of the selected dish (not once the kitchen has it). */
  protected openChoices(): void {
    const l = this.selected();
    if (!l || this.modal() || !this.canChoose()) return;
    this.askChoices(
      l.key,
      menuGroupsFor(this.menu(), l.item_id),
      l.modifiers ?? [],
      l.note ?? '',
      false,
    );
  }

  protected pickChoice(optionId: string): void {
    this.chosen.set(toggleChoice(this.choiceGroups(), this.chosen(), optionId));
    this.choiceError.set(null);
  }

  protected choiceTaken(optionId: string): boolean {
    return this.chosen().includes(optionId);
  }

  protected timesPicked(optionId: string): number {
    return timesPicked(this.chosen(), optionId);
  }

  /** The − on a deal slot: one fewer of that item. */
  protected dropPick(optionId: string): void {
    this.chosen.set(dropChoice(this.chosen(), optionId));
    this.choiceError.set(null);
  }

  protected applyChoices(): void {
    const f = this.choiceFor;
    const l = f && this.lines().find((x) => x.key === f.key);
    if (!f || !l) return this.closeModal();
    const bad = choiceProblem(this.choiceGroups(), this.chosen());
    if (bad) {
      this.choiceError.set({
        key: bad.kind === 'required' ? 'pos.choices.required' : 'pos.choices.tooMany',
        params: { group: bad.group, n: bad.n },
      });
      return;
    }
    this.lines.set(
      this.lines().map((x) =>
        x.key === f.key ? withChoices(x, this.choiceGroups(), this.chosen(), this.choiceNote()) : x,
      ),
    );
    this.choiceFor = null;
    this.modal.set(null);
  }

  protected select(key: number): void {
    this.selectedKey.set(key);
  }

  private moveSelection(step: number): void {
    const list = this.lines();
    if (list.length === 0) return;
    const i = Math.max(
      0,
      list.findIndex((l) => l.key === this.selected()?.key),
    );
    this.selectedKey.set(list[Math.min(list.length - 1, Math.max(0, i + step))].key);
  }

  protected async bump(key: number, step: 1 | -1): Promise<void> {
    if (step < 0) {
      const next = bumpQty(this.lines(), key, step).find((l) => l.key === key);
      if (!(await this.takeBack(key, next ? next.qty : '0'))) return;
    }
    this.lines.set(bumpQty(this.lines(), key, step));
    this.selectedKey.set(key);
  }

  protected async removeLine(key: number): Promise<void> {
    if (!(await this.takeBack(key, '0'))) return;
    this.lines.update((list) => list.filter((l) => l.key !== key));
    if (this.selectedKey() === key) this.selectedKey.set(null);
  }

  /**
   * Bringing a dish the kitchen already has below what was sent takes it back from the kitchen first
   * (R4, ADR-0041): pos.kitchen.void or a supervisor's PIN, logged on the server with the reason.
   */
  private async takeBack(key: number, newQty: string): Promise<boolean> {
    const l = this.lines().find((x) => x.key === key);
    if (!l || l.service || !dec(l.sent || '0').gt(dec(newQty || '0'))) return true;
    const plan = kotToVoid(l, newQty || '0');
    if (!plan) {
      this.message.set({
        tone: 'warning',
        key: 'pos.kitchen.voidOffline',
        params: { item: l.name },
      });
      return false;
    }
    const reason = await this.askVoidReason(l.name);
    if (!reason) return false;
    for (const v of plan) {
      let token: string | undefined;
      for (;;) {
        try {
          await firstValueFrom(
            this.api.voidKitchenLine(v.id, { qty: v.qty, reason, override_token: token }),
          );
          this.lines.set(this.lines().map((x) => (x.key === key ? afterKotVoid(x, [v]) : x)));
          break;
        } catch (e: unknown) {
          const p = toProblem(e);
          const ask = overrideAsked(p);
          if (!ask || token) {
            this.problem.set(p);
            this.message.set({
              tone: 'danger',
              key: 'pos.failed',
              params: { reason: p.detail || p.title },
            });
            return false;
          }
          const t = await this.supervisor.requestOverride(
            ask.action,
            ask.documentId ?? v.id,
            ask.amount,
            { branchId: this.reg.terminal()?.branch_id, reason },
          );
          if (!t) return false;
          token = t;
        }
      }
    }
    this.message.set({ tone: 'success', key: 'pos.kitchen.takenBack', params: { item: l.name } });
    return true;
  }

  // ---------- item search and customer ----------

  protected readonly searchItems = (q: string): Observable<ItemRef[]> =>
    this.sync.online() ? this.lookups.searchItems(q, { sold: true }) : of([]);

  protected async pickItem(item: ItemRef): Promise<void> {
    this.modal.set(null);
    await this.scan(item.code);
  }

  protected readonly searchCustomers = (q: string): Observable<CartCustomer[]> => {
    if (!this.sync.online()) return from(this.reg.localCustomers(q));
    return this.lookups.searchCustomers(q).pipe(
      map((list: PartyRef[]) => list.map(toCustomer)),
      tap({ error: () => this.sync.markOffline() }),
    );
  };

  protected async pickCustomer(c: CartCustomer): Promise<void> {
    this.customer.set(c);
    await this.reg.rememberCustomer(c);
    this.modal.set(null);
  }

  protected walkIn(): void {
    this.customer.set(null);
    this.modal.set(null);
  }

  // ---------- line dialogs ----------

  protected openDiscount(): void {
    const l = this.selected();
    if (!l || this.modal() || l.amount) return;
    this.discountMode.set('amount');
    this.discountValue.set(dec(l.discount).gt(0) ? l.discount : '');
    this.modal.set('discount');
  }

  protected readonly discountAmount = computed(() => {
    const l = this.selected();
    if (!l) return '0.00';
    const v = dec(this.discountValue());
    return this.discountMode() === 'pct'
      ? toFixed(dec(lineGross(l)).times(v).div(100), 2)
      : toFixed(v, 2);
  });

  protected readonly discountTooBig = computed(() => {
    const l = this.selected();
    return !!l && dec(this.discountAmount()).gt(dec(lineGross(l)));
  });

  protected readonly discountNeedsSupervisor = computed(() => {
    const l = this.selected();
    return (
      !!l &&
      !this.canDiscountOver() &&
      !discountWithinLimit(l, this.discountAmount(), this.maxDiscount())
    );
  });

  protected discountPctOf(l: CartLine): string {
    return discountPct(l, this.discountAmount());
  }

  protected applyDiscount(): void {
    const l = this.selected();
    if (!l || this.discountTooBig()) return;
    this.lines.set(setLine(this.lines(), l.key, { discount: this.discountAmount() }));
    this.modal.set(null);
  }

  protected openQty(): void {
    const l = this.selected();
    if (!l || this.modal()) return;
    this.byAmount.set(!!l.amount);
    this.qtyValue.set(l.amount ?? l.qty);
    this.weightValue.set(l.weight ?? '');
    this.kgPriceValue.set(l.kg_price ?? '');
    this.lotValue.set(l.lot_id ?? '');
    this.serialValue.set(l.serials?.join(' ') ?? '');
    this.modal.set('qty');
  }

  protected async applyQty(): Promise<void> {
    const l = this.selected();
    const v = this.qtyValue();
    if (!l || !dec(v).gt(0)) return;
    if (!this.byAmount() && !(await this.takeBack(l.key, v))) return;
    const w = this.weightValue();
    const lot = l.lots?.length ? { lot_id: this.lotValue() || undefined } : {};
    const serials = l.serial_item
      ? {
          serials: this.serialValue()
            .split(/[\s,;]+/)
            .filter(Boolean),
        }
      : {};
    if (weighable(l) && !this.byAmount() && dec(w || '0').gt(0)) {
      if (!dec(this.kgPriceValue() || '0').gt(0)) return;
      this.lines.set(
        setLine(this.lines(), l.key, {
          qty: v,
          weight: w,
          kg_price: this.kgPriceValue(),
          amount: undefined,
          discount: '0',
        }),
      );
      this.modal.set(null);
      return;
    }
    this.lines.set(
      setLine(
        this.lines(),
        l.key,
        this.byAmount()
          ? { amount: v, discount: '0', weight: undefined }
          : { qty: v, amount: undefined, weight: undefined, ...lot, ...serials },
      ),
    );
    this.modal.set(null);
  }

  // ---------- new sale, hold and recall ----------

  protected newSale(): void {
    if (this.modal()) return;
    if (this.lines().length && !this.confirmClear()) {
      this.confirmClear.set(true);
      this.message.set({ tone: 'warning', key: 'pos.confirmClear' });
      return;
    }
    this.resetCart();
  }

  private resetCart(): void {
    this.rx.set(null);
    this.jobRef.set('');
    this.pick.set(null);
    this.table.set(null);
    this.billDisc.set(null);
    this.splitParts.set(0);
    this.couponText.set('');
    this.billValue.set('');
    this.orderType.set('takeaway');
    this.delivery.set(null);
    this.zoneItem = null;
    this.covers.set('');
    this.kots = 0;
    this.lines.set([]);
    this.customer.set(null);
    this.selectedKey.set(null);
    this.clientUuid.set(uuidv7());
    this.confirmClear.set(false);
    this.message.set(null);
    this.problem.set(null);
  }

  protected askHold(): void {
    if (this.modal() || this.lines().length === 0) return;
    this.holdLabel.set(
      this.customer()?.name ??
        `${this.i18n.translate('pos.hold.cart')} ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`,
    );
    this.modal.set('hold');
  }

  protected async hold(): Promise<void> {
    const label = this.holdLabel().trim();
    if (!label || this.lines().length === 0) return;
    await this.guard(async () => {
      const h = await this.reg.hold(label, { lines: this.lines(), customer: this.customer() });
      this.resetCart();
      this.modal.set(null);
      this.message.set({
        tone: 'success',
        key: h.local ? 'pos.hold.doneLocal' : 'pos.hold.done',
        params: { label },
      });
    });
  }

  protected async openHeld(): Promise<void> {
    if (this.modal() || !this.reg.shift()) return;
    this.modal.set('held');
    await this.guard(async () => this.held.set(await this.reg.heldCarts()));
  }

  protected async recall(h: HeldEntry): Promise<void> {
    if (this.lines().length) {
      this.message.set({ tone: 'warning', key: 'pos.held.finishFirst' });
      return;
    }
    await this.guard(async () => {
      const cart = await this.reg.resume(h);
      if (cart) {
        const lines = rekey(cart.lines);
        this.lines.set(lines);
        this.customer.set(cart.customer);
        this.clientUuid.set(uuidv7());
        this.selectedKey.set(lines.at(-1)?.key ?? null);
      }
      this.modal.set(null);
    });
  }

  protected async discardHeld(h: HeldEntry): Promise<void> {
    await this.guard(async () => {
      await this.reg.discardHeld(h);
      this.held.set(await this.reg.heldCarts());
    });
  }

  // ---------- restaurant ----------

  private async loadTables(): Promise<void> {
    try {
      this.tables.set(await firstValueFrom(this.api.tables()));
    } catch {
      this.tables.set([]);
    }
  }

  /** Reads the board; offline or without a kitchen it keeps what it had. */
  protected async loadBoard(): Promise<void> {
    if (!this.reg.shift() || !this.usesOrderTypes() || !this.canKitchen() || !this.sync.online()) return;
    const known = new Set(this.foodpanda().map((o) => o.id));
    try {
      this.board.set(await firstValueFrom(this.api.orderBoard()));
    } catch {
      return;
    }
    if (!this.modal() && groupFoodpanda(this.foodpanda()).waiting.some((o) => !known.has(o.id)))
      this.message.set({ tone: 'warning', key: 'pos.foodpanda.arrived' });
    if (!this.modal() && !this.busy() && this.board().tickets.some((t) => t.lines.some((l) => l.reject_unread)))
      await this.dropRefused();
  }

  /** Takes what the kitchen refused off the open bill. False when something went, so the cashier sees the new total. */
  private async dropRefused(): Promise<boolean> {
    const ids = this.lines().flatMap((l) => (l.kot ?? []).map((k) => k.id));
    if (!ids.length || !this.sync.online()) return true;
    let kitchen;
    try {
      kitchen = await firstValueFrom(this.api.kitchenLinesById(ids));
    } catch {
      return true; // the bill is taken as it stands when the kitchen cannot be asked
    }
    const { lines, gone } = withoutRefused(this.lines(), kitchen);
    if (!gone.length) return true;
    this.lines.set(lines);
    this.message.set({ tone: 'warning', key: 'pos.orders.offBill', params: { items: gone.join(', ') } });
    return false;
  }

  private askVoidReason(item: string): Promise<string> {
    return new Promise((resolve) =>
      this.voidAsk.set({
        item,
        answer: (reason) => {
          this.voidAsk.set(null);
          resolve(reason);
        },
      }),
    );
  }

  protected voidReasons(): string[] {
    const r = this.board().void_reasons;
    return r.length ? r : [this.i18n.translate('pos.kitchen.voidReason')];
  }

  protected openOrders(): void {
    this.openIfShift('orders');
    void this.loadBoard();
  }

  protected async markSoldOut(v: { id: string; name: string; soldOut: boolean }): Promise<void> {
    await this.guard(async () => {
      await firstValueFrom(this.api.setSoldOut(v.id, v.soldOut));
      this.board.set(await firstValueFrom(this.api.orderBoard()));
      const still = !v.soldOut && this.board().sold_out.includes(v.id);
      this.message.set({
        tone: still ? 'warning' : 'success',
        key: still ? 'pos.soldOut.part' : v.soldOut ? 'pos.soldOut.marked' : 'pos.soldOut.back',
        params: { item: v.name },
      });
    });
  }

  /** Moves the chosen table's order here; a table with an order of its own gets the dishes on its bill. */
  protected async moveTo(t: PosTable): Promise<void> {
    const from = this.movingTable();
    if (!from?.held_cart_id || from.id === t.id) return;
    await this.guard(async () => {
      await firstValueFrom(
        this.api.moveTable(from.held_cart_id!, t.id, this.i18n.translate('pos.tables.table', { code: t.code })),
      );
      this.movingTable.set(null);
      this.modal.set(null);
      this.message.set({
        tone: 'success',
        key: t.held_cart_id ? 'pos.tables.joined' : 'pos.tables.moved',
        params: { from: from.code, to: t.code },
      });
      await this.loadTables();
    }, true);
  }

  protected async openTables(): Promise<void> {
    if (this.modal() || !this.reg.shift() || !this.tables().length) return;
    this.movingTable.set(null);
    this.modal.set('tables');
    await this.loadTables();
  }

  /** A free table starts an order; a table with an open order brings it to this register. */
  protected async pickTable(t: PosTable): Promise<void> {
    if (this.lines().length && this.table()?.id !== t.id) {
      this.message.set({ tone: 'warning', key: 'pos.held.finishFirst' });
      this.modal.set(null);
      return;
    }
    await this.guard(async () => {
      if (t.held_cart_id && this.table()?.id !== t.id) {
        const cart = await this.reg.resumeTable(t.held_cart_id);
        const lines = rekey(cart?.lines ?? []);
        this.lines.set(lines);
        this.customer.set(cart?.customer ?? null);
        this.covers.set(cart?.covers ? String(cart.covers) : '');
        this.kots = cart?.kots ?? 0;
        this.clientUuid.set(uuidv7());
        this.selectedKey.set(lines.at(-1)?.key ?? null);
      }
      this.table.set(t);
      this.orderType.set('dine_in');
      this.dropDelivery();
      this.modal.set(null);
      await this.dropRefused();
    }, true);
  }

  /** Prints a kitchen ticket of the lines the kitchen has not seen; a table's order goes back to the table. */
  protected async sendToKitchen(): Promise<void> {
    const t = this.table();
    const items = kitchenLines(this.lines());
    if (this.modal() || !this.tables().length || (!items.length && !t)) return;
    await this.guard(async () => {
      let lines = markSent(this.lines());
      const covers = Number(this.covers()) || 0;
      let no = 0;
      if (items.length && this.sync.online()) {
        try {
          const ticket = await firstValueFrom(
            this.api.sendTicket({
              shift_id: this.reg.shift()!.id,
              table_id: t?.id,
              label: t
                ? this.i18n.translate('pos.tables.table', { code: t.code })
                : this.i18n.translate('pos.orderType.' + (this.orderInfo()?.type ?? 'takeaway')),
              order_type: this.orderInfo()?.type,
              covers: covers || undefined,
              lines: items.map((k) => ({
                item_id: k.item_id!,
                name: k.name,
                detail: k.detail,
                qty: k.qty,
                uom: k.uom,
              })),
            }),
          );
          no = ticket.ticket_no;
          lines = withKot(
            lines,
            items.map((k, i) => ({ key: k.key, id: ticket.lines[i].id, qty: k.qty })),
          );
        } catch {
          // Offline or no kitchen module: the ticket prints from here only, with this till's own number.
        }
      }
      if (t) {
        const label = this.i18n.translate('pos.tables.table', { code: t.code });
        await this.reg.hold(
          label,
          { lines, customer: this.customer(), covers, kots: this.kots + (items.length ? 1 : 0) },
          t.id,
        );
      }
      if (items.length) {
        this.kots++;
        const l = (k: string): string => this.i18n.translate(`pos.kitchen.${k}`);
        this.printer.print(
          kotHtml(
            {
              no: no || this.kots,
              table: t?.code ?? '',
              covers,
              at: new Date(),
              by: this.userName(),
              lines: items,
            },
            {
              title: l('title'),
              table: l('table'),
              takeaway: l('takeaway'),
              guests: l('guests'),
              ticket: l('ticket'),
            },
            this.paper(),
            this.language.dir(),
          ),
        );
      }
      if (t) {
        this.resetCart();
        this.message.set({
          tone: 'success',
          key: items.length ? 'pos.kitchen.sentTable' : 'pos.kitchen.saved',
          params: { table: t.code },
        });
        await this.loadTables();
      } else {
        this.lines.set(lines);
        this.message.set({ tone: 'success', key: 'pos.kitchen.sent', params: {} });
      }
    });
  }

  /** A phone (serial item) is sold with one IMEI per unit: F9 on the line takes them. */
  private serialsReady(): boolean {
    const l = this.lines().find(serialsMissing);
    if (!l) return true;
    this.selectedKey.set(l.key);
    this.message.set({ tone: 'warning', key: 'pos.serialsMissing', params: { item: l.name } });
    return false;
  }

  /** A table's bill gets the register's service charge, as a line of the SERVICE-CHARGE service item. */
  private async serviceCharge(): Promise<boolean> {
    const pct = this.reg.terminal()?.service_charge_pct ?? '0';
    if (!this.table() || !dec(pct).gt(0)) return true;
    try {
      this.serviceItem ??= await firstValueFrom(
        this.api.lookup(this.reg.terminal()!.id, SERVICE_CHARGE_CODE),
      );
    } catch {
      this.message.set({
        tone: 'warning',
        key: 'pos.serviceMissing',
        params: { code: SERVICE_CHARGE_CODE },
      });
      return false;
    }
    this.lines.set(withServiceCharge(this.lines(), pct, this.serviceItem));
    return true;
  }

  // ---------- order types and delivery (R3, ADR-0040) ----------

  private async loadDelivery(): Promise<void> {
    if (!this.canDelivery()) return;
    try {
      const [zones, riders] = await Promise.all([
        firstValueFrom(this.api.zones()),
        firstValueFrom(this.api.riders()),
      ]);
      this.zones.set(zones);
      this.riders.set(riders);
    } catch {
      this.zones.set([]);
    }
  }

  /** Dine-in opens the tables (when there are any), delivery asks for the details. */
  protected setOrderType(t: OrderType): void {
    if (this.modal()) return;
    if (t === 'dine_in' && this.tables().length && !this.table()) {
      void this.openTables();
      return;
    }
    if (t === 'delivery') {
      if (this.table()) {
        this.message.set({ tone: 'warning', key: 'pos.delivery.notAtTable' });
        return;
      }
      void this.loadDelivery();
      this.modal.set('delivery');
      return;
    }
    if (this.table() && t !== 'dine_in') {
      this.message.set({ tone: 'warning', key: 'pos.delivery.notAtTable' });
      return;
    }
    this.orderType.set(t);
    this.dropDelivery();
  }

  private dropDelivery(): void {
    if (!this.delivery()) return;
    this.delivery.set(null);
    this.lines.set(withDeliveryCharge(this.lines(), null, this.zones(), null));
  }

  protected async saveDelivery(d: DeliveryInput): Promise<void> {
    this.delivery.set(d);
    this.orderType.set('delivery');
    this.zoneItem = null;
    this.modal.set(null);
    await this.deliveryCharge();
  }

  /** The zone's charge as a line of its charge item (free from the zone's free-above amount). */
  private async deliveryCharge(): Promise<boolean> {
    const z = this.deliveryZone();
    if (z && !this.zoneItem) {
      try {
        this.zoneItem = await firstValueFrom(this.api.lookup(this.reg.terminal()!.id, z.item_code));
      } catch (e: unknown) {
        this.problem.set(toProblem(e));
        return false;
      }
    }
    this.lines.set(withDeliveryCharge(this.lines(), z, this.zones(), z ? this.zoneItem : null));
    return true;
  }

  private async deliveryReady(): Promise<boolean> {
    if (this.orderType() !== 'delivery') return true;
    if (!this.delivery()) {
      this.modal.set('delivery');
      return false;
    }
    return this.deliveryCharge();
  }

  protected orderInfo(): OrderInfo | undefined {
    if (!this.usesOrderTypes() && !this.table()) return undefined;
    const t = this.table();
    if (t) return { type: 'dine_in', tableId: t.id, covers: Number(this.covers()) || undefined };
    if (this.orderType() === 'delivery' && this.delivery())
      return { type: 'delivery', delivery: this.delivery()! };
    return { type: this.orderType() === 'dine_in' ? 'dine_in' : 'takeaway' };
  }

  protected onSettled(e: { rider: string; amount: string }): void {
    this.message.set({
      tone: 'success',
      key: 'pos.delivery.settled',
      params: { rider: e.rider, amount: this.money(e.amount) },
    });
  }

  protected onReturned(d: Delivery): void {
    this.message.set({ tone: 'warning', key: 'pos.delivery.cameBack', params: { no: d.doc_no } });
  }

  /** A tap on the menu grid sells the dish (its choices are asked as usual). */
  protected setView(v: 'items' | 'cart'): void {
    this.view.set(v);
    localStorage.setItem(VIEW_KEY, v);
  }

  protected async sellTile(code: string): Promise<void> {
    await this.scan(code);
  }

  // ---------- bill discount, coupon, split bill and the guest check (R5, ADR-0042) ----------

  protected openBill(): void {
    if (this.modal() || this.lines().length === 0) return;
    const b = this.billDisc();
    this.billKind.set(b && !b.coupon ? b.kind : 'pct');
    this.billValue.set(b && !b.coupon ? b.value : '');
    this.couponText.set(b?.coupon ?? '');
    this.problem.set(null);
    this.modal.set('bill');
  }

  /** A % or an amount off the whole bill, spread over the lines (each line's limit and approval still apply). */
  protected applyBill(): void {
    const v = this.billValue();
    if (!dec(v || '0').gt(0)) return this.clearBill();
    this.billDisc.set({ kind: this.billKind(), value: v });
    this.lines.set(
      spreadDiscount(this.lines(), billDiscountAmount(this.lines(), this.billKind(), v)),
    );
    this.modal.set(null);
  }

  protected async applyCoupon(): Promise<void> {
    const code = this.couponText().trim();
    if (!code) return;
    await this.guard(async () => {
      const offer = await firstValueFrom(this.api.checkCoupon(code, billBase(this.lines())));
      this.billDisc.set({
        kind: offer.coupon.kind === 'percent' ? 'pct' : 'amount',
        value: offer.coupon.value,
        coupon: offer.coupon.code,
      });
      this.lines.set(spreadDiscount(this.lines(), offer.discount));
      this.modal.set(null);
      this.message.set({
        tone: 'success',
        key: 'pos.bill.couponApplied',
        params: { code: offer.coupon.code, amount: this.money(offer.discount) },
      });
    }, true);
  }

  protected clearBill(): void {
    this.billDisc.set(null);
    this.lines.set(spreadDiscount(this.lines(), '0'));
    this.modal.set(null);
  }

  /** Before paying, the bill discount follows the cart as it is now; a coupon is asked again. */
  private async billReady(): Promise<boolean> {
    const b = this.billDisc();
    if (!b) return true;
    if (!b.coupon) {
      this.lines.set(
        spreadDiscount(this.lines(), billDiscountAmount(this.lines(), b.kind, b.value)),
      );
      return true;
    }
    try {
      const offer = await firstValueFrom(this.api.checkCoupon(b.coupon, billBase(this.lines())));
      this.lines.set(spreadDiscount(this.lines(), offer.discount));
      return true;
    } catch (e: unknown) {
      const p = toProblem(e);
      this.billDisc.set(null);
      this.lines.set(spreadDiscount(this.lines(), '0'));
      this.message.set({
        tone: 'warning',
        key: 'pos.bill.couponDropped',
        params: { reason: p.detail || p.title },
      });
      return false;
    }
  }

  protected openSplit(): void {
    if (this.modal() || this.lines().length === 0) return;
    this.splitPick.set([]);
    this.modal.set('split');
  }

  protected toggleSplit(key: number): void {
    this.splitPick.update((k) => (k.includes(key) ? k.filter((x) => x !== key) : [...k, key]));
  }

  /** Equal parts: one bill, the pay dialog shows what each guest pays. */
  protected async splitEqual(): Promise<void> {
    const n = Math.floor(Number(this.splitN()));
    if (!(n >= 2 && n <= 30)) return;
    this.splitParts.set(n);
    this.modal.set(null);
    await this.openPay();
  }

  /** By items: the chosen lines are paid now; the rest goes back to the table (or to a held cart). */
  protected async splitItems(): Promise<void> {
    const pick = new Set(this.splitPick());
    const now = this.lines().filter((l) => pick.has(l.key) || l.service);
    const rest = this.lines().filter((l) => !pick.has(l.key) && !l.service);
    if (!now.some((l) => !l.service) || !rest.length) return;
    await this.guard(async () => {
      const t = this.table();
      const label = t
        ? this.i18n.translate('pos.tables.table', { code: t.code })
        : this.i18n.translate('pos.bill.restLabel');
      await this.reg.hold(
        label,
        {
          lines: spreadDiscount(rest, '0'),
          customer: this.customer(),
          covers: Number(this.covers()) || 0,
          kots: this.kots,
        },
        t?.id,
      );
      this.lines.set(now);
      this.billDisc.set(null);
      this.lines.set(spreadDiscount(this.lines(), '0'));
      this.modal.set(null);
      this.message.set({
        tone: 'success',
        key: t ? 'pos.bill.restAtTable' : 'pos.bill.restHeld',
        params: { table: t?.code ?? '' },
      });
    });
    if (!this.problem()) await this.openPay();
  }

  /** The guest check: the bill as it stands, printed before paying (not a receipt). */
  protected async printBill(): Promise<void> {
    if (
      this.modal() ||
      this.lines().length === 0 ||
      !(await this.dropRefused()) ||
      !(await this.serviceCharge()) ||
      !(await this.deliveryReady()) ||
      !(await this.billReady())
    )
      return;
    const totals = this.totals();
    const t = this.table();
    const labels = this.receiptLabels();
    labels.offline = this.i18n.translate('pos.bill.guestCheck');
    labels.receipt = this.i18n.translate('pos.bill.order');
    this.printer.print(
      offlineReceiptHtml(
        {
          client_uuid: this.clientUuid(),
          local_no: t ? this.i18n.translate('pos.tables.table', { code: t.code }) : '—',
          doc_no: null,
          invoice_id: null,
          shift_id: this.reg.shift()?.id ?? '',
          at: new Date().toISOString(),
          customer: this.customer()?.name ?? null,
          lines: this.lines().map((l, i) => ({
            line_no: i + 1,
            item_id: l.item_id,
            name: l.name,
            qty: lineQty(l),
            uom: l.uom,
            price: l.price,
            discount: l.amount ? '0' : lineDiscount(l),
            total: lineTotal(l),
          })),
          tenders: [],
          subtotal: totals.subtotal,
          discount: totals.discount,
          total: totals.total,
          change: '0',
          status: 'waiting',
        } as LocalReceipt,
        labels,
        this.paper(),
        this.language.dir(),
      ),
    );
    this.message.set({ tone: 'success', key: 'pos.bill.printed' });
  }

  // ---------- payment ----------

  protected async openPay(): Promise<void> {
    if (
      this.modal() ||
      this.lines().length === 0 ||
      !this.serialsReady() ||
      !this.rxReady() ||
      !(await this.dropRefused()) ||
      !(await this.serviceCharge())
    )
      return;
    if (!(await this.deliveryReady()) || !(await this.billReady())) return;
    this.problem.set(null);
    this.modal.set('pay');
  }

  /** F12 on the cart: the whole bill in cash, exactly, and finish. */
  protected async exactCash(): Promise<void> {
    if (
      this.modal() ||
      this.lines().length === 0 ||
      !this.serialsReady() ||
      !this.rxReady() ||
      !(await this.dropRefused()) ||
      !(await this.serviceCharge())
    )
      return;
    if (!(await this.deliveryReady()) || !(await this.billReady())) return;
    await this.finish([{ method: 'cash', amount: this.totals().total }]);
  }

  /** The cart as a sale paid with `tenders`. */
  private sellRequest(tenders: TenderLine[], overrides?: Record<string, string>): SellRequest {
    return {
      lines: this.lines(),
      tenders,
      customer: this.customer(),
      clientUuid: this.clientUuid(),
      totals: this.totals(),
      pay: payState(this.totals().total, tenders),
      overrides,
      order: this.orderInfo(),
      couponCode: this.billDisc()?.coupon,
      prescription: rxNeed(this.lines()) === 'none' ? null : this.rx(),
      notes: this.hasService() ? this.jobRef() : '',
    };
  }

  /**
   * Posts the sale (or keeps it offline). When the server asks for a supervisor's approval
   * (a discount over the limit, an entered price), the PIN dialog opens and the sale is sent
   * again with the approval.
   */
  async finish(tenders: TenderLine[]): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.problem.set(null);
    const overrides: Record<string, string> = {};
    try {
      for (let attempt = 0; attempt < 4; attempt++) {
        try {
          const out = await this.reg.sell(this.sellRequest(tenders, overrides));
          this.last.set({ receipt: out.receipt, queued: out.queued });
          const warnings = out.result?.warnings ?? [];
          const wasTable = !!this.table();
          this.resetCart();
          this.modal.set(null);
          if (wasTable) void this.loadTables();
          if (warnings.length)
            this.message.set({
              tone: 'warning',
              key: 'pos.saleWarnings',
              params: { list: warnings.join(', ') },
            });
          if (this.autoPrint()) void this.print(out.receipt);
          return;
        } catch (e: unknown) {
          const p = toProblem(e);
          const ask = overrideAsked(p);
          if (!ask) {
            this.problem.set(p);
            if (this.modal() !== 'pay')
              this.message.set({
                tone: 'danger',
                key: 'pos.saleRefused',
                params: { reason: p.detail || p.title },
              });
            return;
          }
          const token = await this.supervisor.requestOverride(
            ask.action,
            ask.documentId ?? this.clientUuid(),
            ask.amount,
            {
              branchId: this.reg.terminal()?.branch_id,
            },
          );
          if (!token) {
            this.problem.set(p);
            return;
          }
          overrides[ask.action] = token;
        }
      }
    } finally {
      this.busy.set(false);
    }
  }

  // ---------- printing ----------

  /** Prints through the templates module (pos_receipt_80 / _58); a receipt not posted yet prints locally. */
  async print(r: LocalReceipt, reprint = false): Promise<void> {
    if (r.invoice_id && this.sync.online()) {
      try {
        const html = await firstValueFrom(
          this.api.printHtml({
            doc_type: 'pos.receipt',
            id: r.invoice_id,
            paper: this.paper(),
            output: 'html',
            reprint: reprint || undefined,
            locale: this.language.lang(),
          }),
        );
        this.printer.print(html);
        return;
      } catch {
        // Fall back to the register's own layout below.
      }
    }
    this.printer.print(
      offlineReceiptHtml(r, this.receiptLabels(), this.paper(), this.language.dir()),
    );
  }

  private receiptLabels(): ReceiptLabels {
    const t = (k: string): string => this.i18n.translate(`pos.receipt.${k}`);
    return {
      title: this.reg.terminal()?.name ?? '',
      offline: t('offline'),
      receipt: t('receipt'),
      date: t('date'),
      customer: t('customer'),
      subtotal: t('subtotal'),
      discount: t('discount'),
      total: t('total'),
      change: t('change'),
      thanks: t('thanks'),
      tenders: Object.fromEntries(
        ['cash', 'card', 'bank', 'wallet', 'cheque'].map((m) => [
          m,
          this.i18n.translate(`pos.tender.${m}`),
        ]),
      ),
    };
  }

  // ---------- receipts, voids, returns ----------

  protected async openReceipts(): Promise<void> {
    if (this.modal() || !this.reg.shift()) return;
    this.problem.set(null);
    this.modal.set('receipts');
    this.receipts.set(await this.reg.receipts());
  }

  /** Voids a receipt of this shift; without pos.sale.void a supervisor approves it with a PIN. */
  async voidReceipt(v: { receipt: LocalReceipt; reason: string }): Promise<void> {
    const id = v.receipt.invoice_id;
    if (!id || this.busy()) return;
    this.busy.set(true);
    this.problem.set(null);
    let token: string | undefined;
    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          await firstValueFrom(this.api.void(id, v.reason, uuidv7(), token));
          await this.reg.markVoid(v.receipt);
          this.receipts.set(await this.reg.receipts());
          this.message.set({
            tone: 'success',
            key: 'pos.receipts.voided',
            params: { no: v.receipt.doc_no ?? v.receipt.local_no },
          });
          return;
        } catch (e: unknown) {
          const p = toProblem(e);
          const ask = overrideAsked(p);
          const got =
            ask && !token
              ? await this.supervisor.requestOverride(
                  ask.action,
                  ask.documentId ?? id,
                  ask.amount,
                  { branchId: this.reg.terminal()?.branch_id, reason: v.reason },
                )
              : null;
          if (!got) {
            this.problem.set(p);
            return;
          }
          token = got;
        }
      }
    } finally {
      this.busy.set(false);
    }
  }

  // ---------- price check (X1): price, stock and the offer running now, without ringing it up ----------

  protected readonly pcCode = signal('');
  // ---------- prescriptions (X5, ADR-0048) ----------

  /** Doctor and patient of the cart, asked for before payment when it has prescription or controlled medicines. */
  protected readonly rx = signal<Prescription | null>(null);
  protected readonly rxDraft = signal<Prescription>({ doctor_name: '', patient_name: '' });
  protected readonly rxNeed = computed(() => rxNeed(this.lines()));
  protected readonly rxDraftProblem = computed(() => rxProblem(this.rxDraft(), this.rxNeed()));
  protected readonly rxError = signal(false);

  /** False (and the prescription dialog opens) while the cart needs a prescription that is missing. */
  private rxReady(): boolean {
    if (!rxProblem(this.rx(), this.rxNeed())) return true;
    this.openRx();
    return false;
  }

  protected openRx(): void {
    if (this.modal()) return;
    this.rxDraft.set({
      doctor_name: '',
      doctor_reg_no: '',
      patient_name: '',
      patient_phone: '',
      rx_no: '',
      ...(this.rx() ?? {}),
    });
    this.rxError.set(false);
    this.modal.set('rx');
  }

  protected setRx(k: keyof Prescription, v: string): void {
    this.rxDraft.update((d) => ({ ...d, [k]: v }));
  }

  protected saveRx(): void {
    if (this.rxDraftProblem()) {
      this.rxError.set(true);
      return;
    }
    const d = this.rxDraft();
    this.rx.set({ ...d, doctor_name: d.doctor_name.trim(), patient_name: d.patient_name.trim() });
    this.modal.set(null);
    void this.openPay();
  }

  /** Other brands of the medicine in the price check (X5). */
  protected readonly pcSubs = signal<Substitute[]>([]);

  protected readonly pcResult = signal<{
    item: LookupResult;
    promo: string;
    one?: string;
    ten?: string;
  } | null>(null);
  protected readonly pcMissing = signal(false);

  protected openPriceCheck(): void {
    if (this.modal() || !this.reg.shift()) return;
    this.pcCode.set('');
    this.pcResult.set(null);
    this.pcMissing.set(false);
    this.modal.set('pricecheck');
    queueMicrotask(() => document.getElementById('pos-price-check')?.focus());
  }

  protected async priceCheck(): Promise<void> {
    const code = this.pcCode().trim();
    if (!code) return;
    this.pcMissing.set(false);
    let item: LookupResult | null = null;
    try {
      item = await this.reg.find(code);
    } catch {
      item = null;
    }
    if (!item) {
      this.pcResult.set(null);
      this.pcMissing.set(true);
      return;
    }
    this.pcResult.set({ item, promo: '' });
    this.pcSubs.set([]);
    if (item.generic_name)
      this.api.substitutes(item.item_id).subscribe({
        next: (s) => {
          if (this.pcResult()?.item === item) this.pcSubs.set(s);
        },
        error: () => undefined,
      });
    // The offer for one unit, or for the bigger quantities a buy-X or mix-and-match needs (shown by name).
    this.api
      .quotePromotions([
        { item_id: item.item_id, qty: '1.000000', unit_price: toMoneyString(item.price) },
        { item_id: item.item_id, qty: '10.000000', unit_price: toMoneyString(item.price) },
      ])
      .subscribe({
        next: (q) => {
          const hit = q.lines.find((l) => dec(l.discount || '0').gt(0));
          if (!hit || this.pcResult()?.item !== item) return;
          const price = dec(item!.price);
          const one = price.minus(dec(q.lines[0]?.discount || '0'));
          const ten = price.times(10).minus(dec(q.lines[1]?.discount || '0'));
          this.pcResult.set({
            item: item!,
            promo: hit.name ?? '',
            one: toMoneyString(one),
            ten: toMoneyString(ten),
          });
        },
        error: () => undefined,
      });
    this.pcCode.set('');
  }

  protected addChecked(): void {
    const r = this.pcResult();
    if (!r) return;
    this.modal.set(null);
    this.add(r.item);
  }

  protected qtyText(v: string): string {
    return formatQty(v);
  }

  // ---------- gift cards and points (X1, ADR-0047; stored value ADR-0020) ----------

  /** What the named customer's points are worth (null: none, or no programme). */
  protected readonly pointsWorth = signal<string | null>(null);
  protected readonly gcMethods = ['cash', 'card'] as const;
  protected readonly gcAmount = signal('');
  protected readonly gcCode = signal('');
  protected readonly gcMethod = signal<'cash' | 'card'>('cash');
  protected readonly gcCard = signal<GiftCard | null>(null);
  protected readonly gcAmountOk = computed(
    () => /^\d+(\.\d{1,2})?$/.test(this.gcAmount().trim()) && dec(this.gcAmount().trim()).gt(0),
  );

  protected openGiftCard(): void {
    if (this.modal() || !this.reg.shift()) return;
    this.gcAmount.set('');
    this.gcCode.set('');
    this.gcCard.set(null);
    this.problem.set(null);
    this.modal.set('giftcard');
  }

  protected sellGiftCard(): void {
    const shift = this.reg.shift();
    if (!shift || this.busy() || !this.gcAmountOk()) return;
    this.busy.set(true);
    this.problem.set(null);
    const code = this.gcCode().trim();
    this.api
      .sellGiftCard({
        shift_id: shift.id,
        amount: toMoneyString(this.gcAmount().trim()),
        method: this.gcMethod(),
        ...(code ? { code } : {}),
      })
      .subscribe({
        next: (c) => {
          this.busy.set(false);
          this.gcCard.set(c);
          this.gcAmount.set('');
          this.gcCode.set(c.code);
        },
        error: (e: unknown) => {
          this.busy.set(false);
          this.problem.set(toProblem(e));
        },
      });
  }

  protected checkGiftCard(): void {
    const code = this.gcCode().trim();
    if (!code || this.busy()) return;
    this.problem.set(null);
    this.api.giftCard(code).subscribe({
      next: (c) => this.gcCard.set(c),
      error: (e: unknown) => {
        this.gcCard.set(null);
        this.problem.set(toProblem(e));
      },
    });
  }

  protected openReturn(): void {
    if (this.modal() || !this.reg.shift()) return;
    this.problem.set(null);
    this.returnReceipt.set(null);
    this.modal.set('return');
  }

  protected async findReceipt(no: string): Promise<void> {
    const r = await this.reg.receiptByNo(no);
    this.returnReceipt.set(r && r.doc_no ? r : null);
    if (r && !r.doc_no) this.message.set({ tone: 'warning', key: 'pos.return.notSynced' });
  }

  /** Item lookup for a return without a receipt (X6). */
  protected readonly returnLookup = async (code: string): Promise<{ item_id: string; name: string; price: string } | null> => {
    const r = await this.reg.find(code);
    return r ? { item_id: r.item_id, name: r.name, price: r.price } : null;
  };

  protected async sendReturn(body: ReturnRequest): Promise<void> {
    await this.guard(async () => {
      const res = await firstValueFrom(this.api.returnGoods(body, uuidv7()));
      this.modal.set(null);
      if (res.voucher) {
        this.message.set({ tone: 'success', key: 'pos.return.doneVoucher', params: { no: res.doc_no, code: res.voucher.code, amount: this.money(res.voucher.balance) } });
        return;
      }
      this.message.set({
        tone: 'success',
        key: 'pos.return.done',
        params: {
          no: res.doc_no,
          refunded: this.money(res.refunded),
          credit: this.money(res.credit_kept),
        },
      });
    }, true);
  }

  /** Goods back and the cart out in one go; the till shows it like any finished sale. */
  protected async exchange(v: { back: ReturnRequest; tenders: TenderLine[]; payOut: 'cash' | 'store_credit' }): Promise<void> {
    if (!this.serialsReady() || !this.rxReady()) return;
    await this.guard(async () => {
      const { receipt, result } = await this.reg.exchange(v.back, this.sellRequest(v.tenders), v.payOut);
      this.last.set({ receipt, queued: false });
      this.resetCart();
      this.modal.set(null);
      this.message.set({
        tone: 'success',
        key: result.voucher ? 'pos.return.doneSwapVoucher' : 'pos.return.doneSwap',
        params: { no: result.return.doc_no, credit: this.money(result.credit), refunded: this.money(result.refunded), code: result.voucher?.code ?? '' },
      });
      if (this.autoPrint()) void this.print(receipt);
    }, true);
  }

  // ---------- cash, reports, close ----------

  protected async moveCash(v: { kind: CashKind; amount: string; reason: string }): Promise<void> {
    const shift = this.reg.shift();
    if (!shift) return;
    await this.guard(async () => {
      const res = await firstValueFrom(
        this.api.moveCash(
          shift.id,
          { kind: v.kind, amount: v.amount, reason: v.reason || undefined },
          uuidv7(),
        ),
      );
      this.modal.set(null);
      this.message.set({
        tone: 'success',
        key: `pos.cash.done.${v.kind}`,
        params: { amount: this.money(v.amount), drawer: this.money(res.drawer_cash) },
      });
    }, true);
  }

  /** No-sale drawer opening; a cashier without pos.drawer.open gets a supervisor's approval. */
  async openDrawer(reason: string): Promise<void> {
    const shift = this.reg.shift();
    if (!shift || this.busy()) return;
    const why = reason.trim() || this.i18n.translate('pos.cash.noSale');
    this.busy.set(true);
    this.problem.set(null);
    let token: string | undefined;
    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          await firstValueFrom(this.api.openDrawer(shift.id, why, uuidv7(), token));
          this.modal.set(null);
          this.message.set({ tone: 'success', key: 'pos.cash.drawerOpened' });
          return;
        } catch (e: unknown) {
          const p = toProblem(e);
          const ask = overrideAsked(p);
          const got =
            ask && !token
              ? await this.supervisor.requestOverride(ask.action, null, ask.amount, {
                  branchId: this.reg.terminal()?.branch_id,
                  reason: why,
                })
              : null;
          if (!got) {
            this.problem.set(p);
            return;
          }
          token = got;
        }
      }
    } finally {
      this.busy.set(false);
    }
  }

  protected async xReport(): Promise<void> {
    const shift = this.reg.shift();
    if (this.modal() || !shift || !this.canX()) return;
    await this.guard(async () => {
      const data = await firstValueFrom(this.api.xReport(shift.id));
      this.report.set({ kind: 'x', data });
      this.modal.set('report');
    });
  }

  protected openClose(): void {
    if (this.modal() || !this.reg.shift()) return;
    this.problem.set(null);
    this.modal.set('close');
  }

  protected async closeShift(v: { denominations: Denomination[]; notes: string }): Promise<void> {
    await this.guard(async () => {
      const res = await this.reg.closeShift(v.denominations, v.notes);
      this.resetCart();
      this.report.set({ kind: 'z', data: res.z_report });
      this.modal.set('report');
    }, true);
  }

  // ---------- sync ----------

  protected async openSync(): Promise<void> {
    if (this.modal() === 'sync' || !this.reg.terminal()) return;
    this.modal.set('sync');
    this.outbox.set(await this.sync.outbox());
  }

  protected async syncNow(retry: boolean): Promise<void> {
    await this.sync.syncNow(retry);
    this.outbox.set(await this.sync.outbox());
  }

  // ---------- dialogs ----------

  protected openIfSelling(m: Modal): void {
    if (!this.modal() && this.reg.shift()) this.modal.set(m);
  }

  protected openIfShift(m: Modal): void {
    if (!this.modal() && this.reg.shift()) {
      this.problem.set(null);
      this.modal.set(m);
    }
  }

  protected closeModal(): void {
    // Closing the choices of a dish just rung up takes the dish off again.
    if (this.modal() === 'choices' && this.choiceFor?.fresh) {
      const key = this.choiceFor.key;
      this.lines.set(this.lines().filter((l) => l.key !== key));
    }
    this.choiceFor = null;
    this.modal.set(null);
    this.problem.set(null);
  }

  private escape(): void {
    const ask = this.voidAsk();
    if (ask) return ask.answer('');
    if (this.modal()) this.closeModal();
    else if (this.scanText()) this.scanText.set('');
    else if (this.confirmClear()) {
      this.confirmClear.set(false);
      this.message.set(null);
    }
  }

  /** Runs an action with the busy flag; a failure shows as a problem (inline when `inline`). */
  private async guard(fn: () => Promise<void>, inline = false): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.problem.set(null);
    try {
      await fn();
    } catch (e: unknown) {
      const p = toProblem(e);
      this.problem.set(p);
      if (!inline && !this.modal())
        this.message.set({
          tone: 'danger',
          key: 'pos.failed',
          params: { reason: p.detail || p.title },
        });
    } finally {
      this.busy.set(false);
    }
  }
}

function toCustomer(p: PartyRef): CartCustomer {
  return {
    id: p.id,
    code: p.code,
    name: p.name,
    phone: p.phone ?? null,
    credit_limit: p.customer?.credit_limit ?? null,
  };
}

function readAutoPrint(): boolean {
  try {
    return localStorage.getItem(AUTOPRINT_KEY) !== '0';
  } catch {
    return true;
  }
}

/** A short tone for an unknown barcode. Silent where audio is not allowed. */
function beep(): void {
  try {
    const Ctx = window.AudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const osc = ctx.createOscillator();
    osc.frequency.value = 880;
    osc.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.15);
    osc.onended = () => void ctx.close();
  } catch {
    // No audio.
  }
}
