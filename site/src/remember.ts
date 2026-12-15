/**
 * "Remember on this device": keeps the opened export in this browser's
 * IndexedDB so it opens again on the next visit. Only when the person ticks
 * the box. Stores the export's JSON text and file details, never the archive
 * password. Nothing leaves the browser.
 */

const DB = "flo-export-mcp";
const STORE = "export";
const KEY = "current";

export interface RememberedExport {
  name: string;
  text: string;
  size: number;
  modified: string;
  savedAt: string;
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function run<T>(
  mode: IDBTransactionMode,
  fn: (s: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function saveExport(value: Omit<RememberedExport, "savedAt">): Promise<void> {
  await run("readwrite", (s) => s.put({ ...value, savedAt: new Date().toISOString() }, KEY));
}

export async function loadExport(): Promise<RememberedExport | null> {
  if (typeof indexedDB === "undefined") return null;
  try {
    const value = (await run("readonly", (s) => s.get(KEY))) as RememberedExport | undefined;
    return value && typeof value.text === "string" ? value : null;
  } catch {
    return null;
  }
}

export async function forgetExport(): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  await run("readwrite", (s) => s.delete(KEY));
}
