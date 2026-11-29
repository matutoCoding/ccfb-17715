// IndexedDB 方案持久化：版本化存储 Scheme，支持增删改查与列表
import type { Scheme } from '../core/types';

const DB_NAME = 'facade-light-studio';
const DB_VERSION = 1;
const STORE = 'schemes';

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: 'id' });
        store.createIndex('updatedAt', 'updatedAt', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function tx<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDB().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(STORE, mode);
        const req = fn(t.objectStore(STORE));
        req.onsuccess = () => {
          t.oncomplete = () => {
            db.close();
            resolve(req.result);
          };
        };
        req.onerror = () => {
          db.close();
          reject(req.error);
        };
      }),
  );
}

export const schemeStore = {
  async put(scheme: Scheme): Promise<void> {
    const record = { ...scheme, updatedAt: Date.now() };
    await tx('readwrite', (s) => s.put(record));
  },

  async get(id: string): Promise<Scheme | undefined> {
    return tx<Scheme | undefined>('readonly', (s) => s.get(id));
  },

  async delete(id: string): Promise<void> {
    await tx('readwrite', (s) => s.delete(id));
  },

  async list(): Promise<Scheme[]> {
    return tx<Scheme[]>('readonly', (s) => s.getAll()).then((arr) =>
      [...arr].sort((a, b) => b.updatedAt - a.updatedAt),
    );
  },

  async duplicate(id: string, newName: string): Promise<Scheme | null> {
    const src = await this.get(id);
    if (!src) return null;
    const copy: Scheme = structuredClone(src);
    copy.id = `scheme-${Date.now()}-${Math.floor(Math.random() * 1e4)}`;
    copy.name = newName;
    copy.updatedAt = Date.now();
    await this.put(copy);
    return copy;
  },
};
