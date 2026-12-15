import type { KeyValueStore } from '@virtuocity/core';

const DB_NAME = 'virtuocity';
const STORES = ['sessions', 'assets', 'library'] as const;
/** Bump when a store is added; upgrading creates the stores that are missing. */
const DB_VERSION = 2;
export type StoreName = (typeof STORES)[number];

/** The app's one IndexedDB database, opened lazily on the given factory. */
export interface Database {
  /** The open connection; a failed open is not kept, so the next call tries again. */
  open(): Promise<IDBDatabase>;
  /** Closes the connection and deletes the whole database; the next open starts empty. */
  reset(): Promise<void>;
}

function request<R>(req: IDBRequest<R>, fallback: string): Promise<R> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error(fallback));
  });
}

export function database(factory: IDBFactory): Database {
  let db: Promise<IDBDatabase> | undefined;
  const forget = () => (db = undefined);

  const open = (): Promise<IDBDatabase> => {
    if (db) return db;
    const req = factory.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      for (const name of STORES) {
        if (!req.result.objectStoreNames.contains(name)) req.result.createObjectStore(name);
      }
    };
    const opened = request(req, 'Could not open storage').then((connection) => {
      // Another tab deleting or upgrading the database: let it, and reopen on next use.
      connection.onversionchange = () => {
        connection.close();
        forget();
      };
      return connection;
    });
    opened.catch(forget);
    db = opened;
    return opened;
  };

  const reset = async (): Promise<void> => {
    const current = db;
    forget();
    if (current) (await current.catch(() => undefined))?.close();
    const req = factory.deleteDatabase(DB_NAME);
    await new Promise<void>((resolve, reject) => {
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error ?? new Error('Could not delete storage'));
      req.onblocked = () =>
        reject(new Error('Virtuocity is open in another tab. Close the other tabs and try again.'));
    });
  };

  return { open, reset };
}

let shared: Database | undefined;
const app = (): Database => (shared ??= database(indexedDB));

/** Deletes everything the app keeps in IndexedDB (settings and API keys stay). */
export const resetStorage = (): Promise<void> => app().reset();

async function run<R>(
  store: StoreName,
  mode: IDBTransactionMode,
  action: (s: IDBObjectStore) => IDBRequest<R>,
): Promise<R> {
  const connection = await app().open();
  return request(
    action(connection.transaction(store, mode).objectStore(store)),
    'Storage request failed',
  );
}

/** The browser's IndexedDB as a core `KeyValueStore`. */
export function indexedDbStore<T>(store: StoreName): KeyValueStore<T> {
  return {
    get: (key) => run(store, 'readonly', (s) => s.get(key) as IDBRequest<T | undefined>),
    set: async (key, value) => void (await run(store, 'readwrite', (s) => s.put(value, key))),
    delete: async (key) => void (await run(store, 'readwrite', (s) => s.delete(key))),
    keys: async () => (await run(store, 'readonly', (s) => s.getAllKeys())).map((k) => String(k)),
  };
}
