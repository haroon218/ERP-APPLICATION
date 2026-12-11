import { InjectionToken } from '@angular/core';

/**
 * The register's local database (docs/10 §8.1): one IndexedDB database per register,
 * `erp-pos-<terminalId>`, so two registers on one PC never mix their receipts.
 *
 * - outbox: receipts rung up offline, waiting for POST /pos/sync (key: client_uuid)
 * - receipts: receipts of this register, posted or waiting (key: client_uuid), for reprint,
 *   voids and returns
 * - held: carts held while offline (key: local id)
 * - catalog: items already scanned, by barcode or code (key: code), so scanning works offline
 * - customers: customers already picked (key: id)
 * - meta: small values such as the receipt sequence (key: name)
 */
export type PosStoreName = 'outbox' | 'receipts' | 'held' | 'catalog' | 'customers' | 'meta';

export const POS_STORES: PosStoreName[] = ['outbox', 'receipts', 'held', 'catalog', 'customers', 'meta'];

export interface PosStore {
  get<T>(store: PosStoreName, key: string): Promise<T | undefined>;
  all<T>(store: PosStoreName): Promise<T[]>;
  put<T>(store: PosStoreName, key: string, value: T): Promise<void>;
  delete(store: PosStoreName, key: string): Promise<void>;
  count(store: PosStoreName): Promise<number>;
}

const DB_VERSION = 1;

/** IndexedDB, opened lazily. Values are stored out-of-line under the given key. */
export class IdbPosStore implements PosStore {
  private db: Promise<IDBDatabase> | null = null;

  constructor(private readonly name: string) {}

  get<T>(store: PosStoreName, key: string): Promise<T | undefined> {
    return this.req<T | undefined>(store, 'readonly', (s) => s.get(key) as IDBRequest<T | undefined>);
  }

  all<T>(store: PosStoreName): Promise<T[]> {
    return this.req<T[]>(store, 'readonly', (s) => s.getAll() as IDBRequest<T[]>);
  }

  async put<T>(store: PosStoreName, key: string, value: T): Promise<void> {
    await this.req(store, 'readwrite', (s) => s.put(value, key));
  }

  async delete(store: PosStoreName, key: string): Promise<void> {
    await this.req(store, 'readwrite', (s) => s.delete(key));
  }

  count(store: PosStoreName): Promise<number> {
    return this.req<number>(store, 'readonly', (s) => s.count());
  }

  private open(): Promise<IDBDatabase> {
    return (this.db ??= new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open(this.name, DB_VERSION);
      r.onupgradeneeded = () => {
        for (const s of POS_STORES) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s);
      };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => {
        this.db = null;
        reject(r.error);
      };
    }));
  }

  private async req<T>(store: PosStoreName, mode: IDBTransactionMode, op: (s: IDBObjectStore) => IDBRequest): Promise<T> {
    const db = await this.open();
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const r = op(tx.objectStore(store));
      tx.oncomplete = () => resolve(r.result as T);
      tx.onerror = () => reject(tx.error ?? r.error);
      tx.onabort = () => reject(tx.error ?? r.error);
    });
  }
}

/** Same contract in memory: for tests and for browsers without IndexedDB (nothing survives a reload). */
export class MemoryPosStore implements PosStore {
  private readonly data = new Map<PosStoreName, Map<string, unknown>>();

  private s(store: PosStoreName): Map<string, unknown> {
    let m = this.data.get(store);
    if (!m) this.data.set(store, (m = new Map()));
    return m;
  }

  async get<T>(store: PosStoreName, key: string): Promise<T | undefined> {
    return structuredClone(this.s(store).get(key)) as T | undefined;
  }

  async all<T>(store: PosStoreName): Promise<T[]> {
    return [...this.s(store).values()].map((v) => structuredClone(v) as T);
  }

  async put<T>(store: PosStoreName, key: string, value: T): Promise<void> {
    this.s(store).set(key, structuredClone(value));
  }

  async delete(store: PosStoreName, key: string): Promise<void> {
    this.s(store).delete(key);
  }

  async count(store: PosStoreName): Promise<number> {
    return this.s(store).size;
  }
}

/** Opens the store of one register. Tests provide a factory that returns a MemoryPosStore. */
export const POS_STORE_FACTORY = new InjectionToken<(terminalId: string) => PosStore>('POS_STORE_FACTORY', {
  providedIn: 'root',
  factory: () => (terminalId: string) =>
    typeof indexedDB === 'undefined' ? new MemoryPosStore() : new IdbPosStore(`erp-pos-${terminalId}`),
});
