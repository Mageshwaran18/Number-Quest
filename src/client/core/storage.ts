// Small key-value wrapper over localStorage / sessionStorage. Browsers can
// refuse storage (privacy modes, blocked cookies, a full quota), and even
// reading `window.localStorage` can throw. Every call is guarded, and when the
// real storage fails the value is kept in memory instead, so the app keeps
// working for as long as the page stays open; it just cannot remember anything
// across a reload.

export interface KeyValueStore {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
  /** False once the browser refused to store something (the app is running on memory only). */
  readonly persistent: boolean;
}

/** A store that only lives in memory. Used as the fallback and in tests. */
export function createMemoryStore(): KeyValueStore {
  const values = new Map<string, string>();
  return {
    persistent: false,
    get: (key) => values.get(key) ?? null,
    set: (key, value) => void values.set(key, value),
    remove: (key) => void values.delete(key),
  };
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** Wraps a storage that may be missing or broken. `open` is called lazily so a throwing getter is caught. */
export function createSafeStore(open: () => StorageLike | null): KeyValueStore {
  const memory = new Map<string, string>();
  let backend: StorageLike | null | undefined;
  let broken = false;

  const resolve = (): StorageLike | null => {
    if (backend !== undefined) return backend;
    try {
      backend = open() ?? null; // a missing storage object is as unusable as a null one
    } catch {
      backend = null;
    }
    if (!backend) broken = true;
    return backend;
  };

  return {
    get persistent() {
      const store = resolve(); // open it first: that is what finds out whether it is broken
      return !broken && store !== null;
    },
    get(key) {
      if (memory.has(key)) return memory.get(key) ?? null; // a failed write wins over an older stored value
      try {
        return resolve()?.getItem(key) ?? null;
      } catch {
        broken = true;
        return null;
      }
    },
    set(key, value) {
      try {
        const store = resolve();
        if (!store) throw new Error('no storage');
        store.setItem(key, value);
        memory.delete(key);
      } catch {
        broken = true;
        memory.set(key, value);
      }
    },
    remove(key) {
      memory.delete(key);
      try {
        resolve()?.removeItem(key);
      } catch {
        broken = true;
      }
    },
  };
}

export const browserLocalStore = (): KeyValueStore => createSafeStore(() => window.localStorage);
export const browserSessionStore = (): KeyValueStore => createSafeStore(() => window.sessionStorage);

/** Reads JSON from a store; anything missing or unreadable is `null`. */
export function readJson(store: KeyValueStore, key: string): unknown {
  const raw = store.get(key);
  if (raw === null) return null;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

export function writeJson(store: KeyValueStore, key: string, value: unknown): void {
  store.set(key, JSON.stringify(value));
}
