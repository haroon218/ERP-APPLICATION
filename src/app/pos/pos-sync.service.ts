import { DOCUMENT, DestroyRef, Injectable, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ProblemDetails, toProblem } from '../core/errors/problem';
import { TenderLine, uuidv7 } from './pos-cart';
import { PosStore } from './pos-db';
import { PosApi, SaleInput, SyncConflict, SyncError, SyncItemResult } from './pos.api';

/** Most receipts one POST /pos/sync may carry (docs/10 §8.2). */
export const SYNC_BATCH = 50;
/** How often the register tries to send waiting receipts. */
export const SYNC_EVERY_MS = 10_000;

/** A receipt waiting in the outbox for POST /pos/sync. */
export interface OutboxEntry {
  client_uuid: string;
  local_no: string;
  terminal_id: string;
  shift_id: string;
  body: SaleInput;
  total: string;
  queued_at: string;
  /**
   * waiting: not sent yet (or the server was not reached); held: the server keeps it until the
   * stock is there or a supervisor posts it; failed: the server could not post it.
   */
  status: 'waiting' | 'held' | 'failed';
  error: SyncError | null;
  attempts: number;
}

export interface ReceiptLine {
  line_no: number;
  item_id: string;
  name: string;
  qty: string;
  uom: string;
  price: string;
  discount: string;
  total: string;
}

/** A receipt of this register, kept for reprint, voids and returns. */
export interface LocalReceipt {
  client_uuid: string;
  /** Number the register gave it (offline); the server's doc_no once posted. */
  local_no: string;
  doc_no: string | null;
  invoice_id: string | null;
  shift_id: string;
  at: string;
  customer: string | null;
  lines: ReceiptLine[];
  tenders: TenderLine[];
  subtotal: string;
  discount: string;
  total: string;
  change: string;
  status: 'posted' | 'waiting' | 'held' | 'failed' | 'void';
}

/** One row of the sync results list. */
export interface SyncRow {
  client_uuid: string;
  local_no: string;
  status: SyncItemResult['status'];
  doc_no: string | null;
  total: string;
  error: SyncError | null;
  warnings: string[];
  conflicts: SyncConflict[];
}

/** Statuses that mean the receipt is posted on the server. */
export const POSTED_STATUSES = ['accepted', 'accepted_with_conflict', 'duplicate'];

/** True when the server could not be reached, so the receipt should wait in the outbox. */
export function isNetworkProblem(p: ProblemDetails): boolean {
  return p.status === 0 || p.status >= 500;
}

/**
 * Online state and the outbox of receipts rung up offline (docs/10 §8). Receipts wait in
 * IndexedDB with their client_uuid and go to POST /pos/sync in batches of up to 50 when the
 * server answers again. Posted receipts (accepted, accepted with conflicts, duplicate) leave the
 * outbox; held and failed ones stay, marked with the server's reason, until they are sent again.
 */
@Injectable()
export class PosSync {
  private readonly api = inject(PosApi);
  private readonly doc = inject(DOCUMENT);
  private store: PosStore | null = null;
  private terminalId = '';
  private timer: ReturnType<typeof setInterval> | null = null;
  private running: Promise<SyncRow[]> | null = null;

  /** Whether the server answered the last request. */
  readonly online = signal(typeof navigator === 'undefined' ? true : navigator.onLine);
  /** Receipts in the outbox (waiting and failed). */
  readonly waiting = signal(0);
  /** Receipts the server kept without posting (held or failed): they wait for Retry. */
  readonly failed = signal(0);
  readonly syncing = signal(false);
  /** Per-receipt results of the last sync. */
  readonly results = signal<SyncRow[]>([]);
  /** Why the last sync could not run (not a per-receipt failure). */
  readonly problem = signal<ProblemDetails | null>(null);

  constructor() {
    const win = this.doc.defaultView;
    const goOnline = (): void => {
      this.online.set(true);
      void this.syncNow();
    };
    const goOffline = (): void => this.online.set(false);
    win?.addEventListener('online', goOnline);
    win?.addEventListener('offline', goOffline);
    inject(DestroyRef).onDestroy(() => {
      win?.removeEventListener('online', goOnline);
      win?.removeEventListener('offline', goOffline);
      this.stop();
    });
  }

  /** Works with this register's store from now on and starts the sync timer. */
  async attach(store: PosStore, terminalId: string, autoSync = true): Promise<void> {
    this.store = store;
    this.terminalId = terminalId;
    await this.refreshCounts();
    this.stop();
    if (autoSync) {
      this.timer = setInterval(() => {
        if (this.waiting() > this.failed()) void this.syncNow();
      }, SYNC_EVERY_MS);
    }
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  markOnline(): void {
    this.online.set(true);
  }

  markOffline(): void {
    this.online.set(false);
  }

  /** Stores a receipt rung up offline. */
  async queue(entry: OutboxEntry, receipt: LocalReceipt): Promise<void> {
    const store = this.need();
    await store.put('outbox', entry.client_uuid, entry);
    await store.put('receipts', receipt.client_uuid, receipt);
    await this.refreshCounts();
  }

  async outbox(): Promise<OutboxEntry[]> {
    const all = await this.need().all<OutboxEntry>('outbox');
    return all.filter((e) => e.terminal_id === this.terminalId).sort((a, b) => a.queued_at.localeCompare(b.queued_at));
  }

  /**
   * Sends waiting receipts (and failed ones when `retryFailed`) in batches of 50. Stops at the
   * first batch the server does not answer. Returns the per-receipt results.
   */
  syncNow(retryFailed = false): Promise<SyncRow[]> {
    if (this.running) return this.running;
    if (!this.store) return Promise.resolve([]);
    this.running = this.run(retryFailed).finally(() => {
      this.running = null;
      this.syncing.set(false);
    });
    return this.running;
  }

  private async run(retryFailed: boolean): Promise<SyncRow[]> {
    const todo = (await this.outbox()).filter((e) => e.status === 'waiting' || retryFailed);
    if (todo.length === 0) return [];
    this.syncing.set(true);
    this.problem.set(null);
    const rows: SyncRow[] = [];
    for (let i = 0; i < todo.length; i += SYNC_BATCH) {
      const batch = todo.slice(i, i + SYNC_BATCH);
      const shifts = new Set(batch.map((e) => e.shift_id));
      let results: SyncItemResult[];
      try {
        const res = await firstValueFrom(
          this.api.sync(
            {
              terminal_id: this.terminalId,
              shift_id: shifts.size === 1 ? batch[0].shift_id : undefined,
              device_id: deviceId(),
              sales: batch.map((e) => e.body),
            },
            uuidv7(),
          ),
        );
        results = res.results ?? [];
        this.online.set(true);
      } catch (e: unknown) {
        const p = toProblem(e);
        if (p.status === 0) this.online.set(false);
        this.problem.set(p);
        break;
      }
      for (const r of results) {
        const entry = batch.find((e) => e.client_uuid === r.client_uuid) ?? batch[r.seq - 1];
        if (!entry) continue;
        rows.push(await this.settle(entry, r));
      }
    }
    if (rows.length) this.results.set(rows);
    await this.refreshCounts();
    return rows;
  }

  /** Applies the server's answer for one receipt to the outbox and the local receipt. */
  private async settle(entry: OutboxEntry, r: SyncItemResult): Promise<SyncRow> {
    const store = this.need();
    const receipt = await store.get<LocalReceipt>('receipts', entry.client_uuid);
    const ok = POSTED_STATUSES.includes(r.status);
    const kept = r.status === 'held' ? 'held' : 'failed';
    if (ok) {
      await store.delete('outbox', entry.client_uuid);
      if (receipt) await store.put('receipts', receipt.client_uuid, { ...receipt, status: 'posted', doc_no: r.doc_no ?? null, invoice_id: r.invoice_id ?? null });
    } else {
      await store.put('outbox', entry.client_uuid, { ...entry, status: kept, error: r.error ?? null, attempts: entry.attempts + 1 });
      if (receipt) await store.put('receipts', receipt.client_uuid, { ...receipt, status: kept });
    }
    return {
      client_uuid: entry.client_uuid,
      local_no: entry.local_no,
      status: r.status,
      doc_no: r.doc_no ?? null,
      total: ok ? r.total : entry.total,
      error: r.error ?? null,
      warnings: r.warnings ?? [],
      conflicts: r.conflicts ?? [],
    };
  }

  async refreshCounts(): Promise<void> {
    if (!this.store) return;
    const list = await this.outbox();
    this.waiting.set(list.length);
    this.failed.set(list.filter((e) => e.status !== 'waiting').length);
  }

  private need(): PosStore {
    if (!this.store) throw new Error('No register is open');
    return this.store;
  }
}

const DEVICE_KEY = 'erp.pos.device';

/** This browser's id, sent with each sync batch. */
export function deviceId(): string {
  try {
    let id = localStorage.getItem(DEVICE_KEY);
    if (!id) localStorage.setItem(DEVICE_KEY, (id = uuidv7()));
    return id;
  } catch {
    return 'browser';
  }
}
