// Tiny IndexedDB key-value store. localStorage caps out around 5 MB, and a few PDF pages blow past that.

let dbp: Promise<IDBDatabase> | null = null;

function db() {
  dbp ??= new Promise((res, rej) => {
    const r = indexedDB.open("margin", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("kv");
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}

function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  return db().then((d) => new Promise<T>((res, rej) => {
    const tx = d.transaction("kv", mode);
    const req = fn(tx.objectStore("kv"));
    tx.oncomplete = () => res(req.result as T);
    tx.onerror = () => rej(tx.error);
  }));
}

export const get = <T>(key: string) => run<T | undefined>("readonly", (s) => s.get(key));
export const set = (key: string, value: unknown) => run<void>("readwrite", (s) => s.put(value, key));
export const del = (key: string) => run<void>("readwrite", (s) => s.delete(key));
