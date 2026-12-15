// Unit tests for the browser-side core modules that need no real DOM:
// storage, profile, theme, the motion helpers and the game formatting helpers.
//
// Expected values are worked out by hand from the intended behaviour (the
// arithmetic is in the comments), not copied from what the code returns.
// There is no window or document in this Node environment, so every browser
// object a module touches is a small hand-written fake.

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  animate,
  clamp01,
  countUp,
  countUpValue,
  easeInOutCubic,
  easeOutCubic,
  onReducedMotionChange,
  prefersReducedMotion,
  REDUCED_MOTION_QUERY,
  watchVisibility,
} from '../../src/client/core/motion.js';
import {
  AVATAR_IDS,
  AVATAR_LABELS,
  type AvatarId,
  avatarForName,
  isAvatarId,
  KEY_AVATARS,
  KEY_LAST_PLAYER,
  loadLastPlayer,
  rememberPlayer,
} from '../../src/client/core/profile.js';
import {
  browserLocalStore,
  browserSessionStore,
  createMemoryStore,
  createSafeStore,
  type KeyValueStore,
  readJson,
  writeJson,
} from '../../src/client/core/storage.js';
import {
  createThemeController,
  otherTheme,
  parseTheme,
  resolveTheme,
  THEME_COLORS,
  THEME_KEY,
  type Theme,
} from '../../src/client/core/theme.js';
import {
  attemptsText,
  formatPoints,
  hintsText,
  relativeTime,
  signedPoints,
  streakText,
  winRateText,
} from '../../src/client/game/format.js';
import { validateUsername } from '../../src/shared/username.js';
import { cases, show } from './cases.js';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

// ===========================================================================
// storage.ts
// ===========================================================================

/** A hand-written stand-in for window.localStorage. Each kind of call can be made to throw. */
function fakeStorage(initial: Record<string, string> = {}) {
  const data = new Map<string, string>(Object.entries(initial));
  const fail = { get: false, set: false, remove: false };
  return {
    data,
    fail,
    getItem: vi.fn((key: string): string | null => {
      if (fail.get) throw new Error('SecurityError: storage is blocked');
      return data.get(key) ?? null;
    }),
    setItem: vi.fn((key: string, value: string): void => {
      if (fail.set) throw new Error('QuotaExceededError: storage is full');
      data.set(key, value);
    }),
    removeItem: vi.fn((key: string): void => {
      if (fail.remove) throw new Error('SecurityError: storage is blocked');
      data.delete(key);
    }),
  };
}

describe('storage: createMemoryStore', () => {
  it('is not persistent', () => {
    expect(createMemoryStore().persistent).toBe(false);
  });

  it('returns null for a key that was never set', () => {
    expect(createMemoryStore().get('missing')).toBeNull();
  });

  it('reads back what was set', () => {
    const store = createMemoryStore();
    store.set('a', '1');
    expect(store.get('a')).toBe('1');
  });

  it('overwrites an existing value', () => {
    const store = createMemoryStore();
    store.set('a', '1');
    store.set('a', '2');
    expect(store.get('a')).toBe('2');
  });

  it('keeps different keys apart', () => {
    const store = createMemoryStore();
    store.set('a', '1');
    store.set('b', '2');
    expect(store.get('a')).toBe('1');
    expect(store.get('b')).toBe('2');
  });

  it('keeps an empty string as an empty string, not as missing', () => {
    const store = createMemoryStore();
    store.set('a', '');
    expect(store.get('a')).toBe('');
  });

  it('removes a key and leaves the others alone', () => {
    const store = createMemoryStore();
    store.set('a', '1');
    store.set('b', '2');
    store.remove('a');
    expect(store.get('a')).toBeNull();
    expect(store.get('b')).toBe('2');
  });

  it('treats removing a key that is not there as a no-op', () => {
    const store = createMemoryStore();
    expect(() => store.remove('missing')).not.toThrow();
    expect(store.get('missing')).toBeNull();
  });

  it('does not share values between two stores', () => {
    const first = createMemoryStore();
    const second = createMemoryStore();
    first.set('a', '1');
    expect(second.get('a')).toBeNull();
  });
});

describe('storage: createSafeStore with working storage', () => {
  it('is persistent', () => {
    expect(createSafeStore(() => fakeStorage()).persistent).toBe(true);
  });

  it('writes through to the storage', () => {
    const backend = fakeStorage();
    const store = createSafeStore(() => backend);
    store.set('a', '1');
    expect(backend.data.get('a')).toBe('1');
    expect(store.get('a')).toBe('1');
  });

  it('reads values that were already in the storage', () => {
    const store = createSafeStore(() => fakeStorage({ saved: 'earlier visit' }));
    expect(store.get('saved')).toBe('earlier visit');
  });

  it('returns null for a key that is not stored', () => {
    expect(createSafeStore(() => fakeStorage()).get('missing')).toBeNull();
  });

  it('removes through to the storage', () => {
    const backend = fakeStorage({ a: '1', b: '2' });
    const store = createSafeStore(() => backend);
    store.remove('a');
    expect(backend.data.has('a')).toBe(false);
    expect(backend.data.get('b')).toBe('2');
    expect(store.get('a')).toBeNull();
  });

  it('keeps an empty string as an empty string, not as missing', () => {
    const store = createSafeStore(() => fakeStorage());
    store.set('a', '');
    expect(store.get('a')).toBe('');
  });

  it('does not open the storage until it is first used', () => {
    const open = vi.fn(() => fakeStorage());
    const store = createSafeStore(open);
    expect(open).not.toHaveBeenCalled();
    store.get('a');
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('opens the storage once, however often it is used', () => {
    const open = vi.fn(() => fakeStorage());
    const store = createSafeStore(open);
    store.set('a', '1');
    store.get('a');
    store.remove('a');
    void store.persistent;
    expect(open).toHaveBeenCalledTimes(1);
  });
});

describe('storage: createSafeStore without usable storage', () => {
  const unusable: [string, () => ReturnType<typeof fakeStorage> | null][] = [
    [
      'open() throws',
      () => {
        throw new Error('SecurityError: access to storage is denied');
      },
    ],
    ['open() returns null', () => null],
  ];

  cases(unusable, (name) => `${name}: persistent is false before anything is stored`, (_name, open) => {
    expect(createSafeStore(open).persistent).toBe(false);
  });

  cases(unusable, (name) => `${name}: a key that was never set reads as null`, (_name, open) => {
    expect(createSafeStore(open).get('missing')).toBeNull();
  });

  cases(unusable, (name) => `${name}: a written value is kept in memory and read back`, (_name, open) => {
    const store = createSafeStore(open);
    expect(() => store.set('a', '1')).not.toThrow();
    expect(store.get('a')).toBe('1');
    expect(store.persistent).toBe(false);
  });

  cases(unusable, (name) => `${name}: a value can be overwritten and then removed`, (_name, open) => {
    const store = createSafeStore(open);
    store.set('a', '1');
    store.set('a', '2');
    expect(store.get('a')).toBe('2');
    expect(() => store.remove('a')).not.toThrow();
    expect(store.get('a')).toBeNull();
  });

  cases(unusable, (name) => `${name}: removing a key that is not there does not throw`, (_name, open) => {
    expect(() => createSafeStore(open).remove('missing')).not.toThrow();
  });

  cases(unusable, (name) => `${name}: open is tried once, not on every call`, (_name, open) => {
    const spy = vi.fn(open);
    const store = createSafeStore(spy);
    store.set('a', '1');
    store.get('a');
    store.remove('a');
    void store.persistent;
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('does not throw when open() throws at creation time of the store', () => {
    expect(() =>
      createSafeStore(() => {
        throw new Error('boom');
      }),
    ).not.toThrow();
  });

  // window.localStorage is typed as always present, but a locked-down browser can leave the property undefined.
  // The store already treats any falsy result as "no storage", so undefined should behave exactly like null.
  describe('when open() returns undefined (a missing storage object)', () => {
    const missing = () => undefined as unknown as null;

    it('keeps values in memory and reads them back', () => {
      const store = createSafeStore(missing);
      store.set('a', '1');
      expect(store.get('a')).toBe('1');
      store.remove('a');
      expect(store.get('a')).toBeNull();
    });

    it('reports persistent = false from the very first read, and keeps saying so', () => {
      const store = createSafeStore(missing);
      expect(store.persistent).toBe(false);
      expect(store.persistent).toBe(false);
    });

    it('does not ask open() again on every call', () => {
      const open = vi.fn(missing);
      const store = createSafeStore(open);
      store.set('a', '1');
      store.remove('a');
      store.remove('b');
      expect(open).toHaveBeenCalledTimes(1);
    });
  });
});

describe('storage: createSafeStore when the storage refuses a write (quota)', () => {
  it('keeps the value in memory and get() returns it', () => {
    const backend = fakeStorage();
    backend.fail.set = true;
    const store = createSafeStore(() => backend);
    expect(() => store.set('a', '1')).not.toThrow();
    expect(store.get('a')).toBe('1');
    expect(backend.data.has('a')).toBe(false);
  });

  it('stops being persistent', () => {
    const backend = fakeStorage();
    const store = createSafeStore(() => backend);
    expect(store.persistent).toBe(true);
    backend.fail.set = true;
    store.set('a', '1');
    expect(store.persistent).toBe(false);
  });

  it('lets the failed write win over an older stored value', () => {
    const backend = fakeStorage({ a: 'old' });
    const store = createSafeStore(() => backend);
    backend.fail.set = true;
    store.set('a', 'new');
    expect(store.get('a')).toBe('new');
  });

  it('remove clears the in-memory copy and the stored copy', () => {
    const backend = fakeStorage({ a: 'old' });
    const store = createSafeStore(() => backend);
    backend.fail.set = true;
    store.set('a', 'new');
    store.remove('a');
    expect(store.get('a')).toBeNull();
    expect(backend.data.has('a')).toBe(false);
  });

  it('a later successful write replaces the in-memory copy', () => {
    const backend = fakeStorage();
    const store = createSafeStore(() => backend);
    backend.fail.set = true;
    store.set('a', 'in memory');
    backend.fail.set = false;
    store.set('a', 'stored');
    expect(store.get('a')).toBe('stored');
    expect(backend.data.get('a')).toBe('stored');
  });

  it('keeps values that were stored before the failure readable', () => {
    const backend = fakeStorage();
    const store = createSafeStore(() => backend);
    store.set('before', 'ok');
    backend.fail.set = true;
    store.set('after', 'memory only');
    expect(store.get('before')).toBe('ok');
    expect(store.get('after')).toBe('memory only');
  });

  it('keeps persistent false even after a later write succeeds (the browser refused once)', () => {
    const backend = fakeStorage();
    const store = createSafeStore(() => backend);
    backend.fail.set = true;
    store.set('a', '1');
    backend.fail.set = false;
    store.set('b', '2');
    expect(store.persistent).toBe(false);
  });
});

describe('storage: createSafeStore when other calls throw', () => {
  it('getItem throwing yields null and never throws', () => {
    const backend = fakeStorage({ a: '1' });
    backend.fail.get = true;
    const store = createSafeStore(() => backend);
    expect(() => store.get('a')).not.toThrow();
    expect(store.get('a')).toBeNull();
  });

  it('getItem throwing makes the store non-persistent', () => {
    const backend = fakeStorage({ a: '1' });
    const store = createSafeStore(() => backend);
    backend.fail.get = true;
    store.get('a');
    expect(store.persistent).toBe(false);
  });

  it('a value held in memory is still readable when getItem throws', () => {
    const backend = fakeStorage();
    backend.fail.set = true;
    backend.fail.get = true;
    const store = createSafeStore(() => backend);
    store.set('a', 'memory');
    expect(store.get('a')).toBe('memory');
  });

  it('removeItem throwing does not throw and still clears the in-memory copy', () => {
    const backend = fakeStorage();
    const store = createSafeStore(() => backend);
    backend.fail.set = true;
    store.set('a', 'memory');
    backend.fail.remove = true;
    expect(() => store.remove('a')).not.toThrow();
    expect(store.get('a')).toBeNull();
    expect(store.persistent).toBe(false);
  });
});

describe('storage: browserLocalStore and browserSessionStore', () => {
  it('browserLocalStore uses window.localStorage', () => {
    const local = fakeStorage();
    const session = fakeStorage();
    vi.stubGlobal('window', { localStorage: local, sessionStorage: session });
    const store = browserLocalStore();
    store.set('a', '1');
    expect(local.data.get('a')).toBe('1');
    expect(session.data.size).toBe(0);
    expect(store.persistent).toBe(true);
  });

  it('browserSessionStore uses window.sessionStorage', () => {
    const local = fakeStorage();
    const session = fakeStorage();
    vi.stubGlobal('window', { localStorage: local, sessionStorage: session });
    const store = browserSessionStore();
    store.set('a', '1');
    expect(session.data.get('a')).toBe('1');
    expect(local.data.size).toBe(0);
    expect(store.persistent).toBe(true);
  });

  it('falls back to memory when reading window.localStorage throws (blocked cookies)', () => {
    const blocked = {};
    Object.defineProperty(blocked, 'localStorage', {
      get() {
        throw new Error('SecurityError: access to storage is denied');
      },
    });
    vi.stubGlobal('window', blocked);
    const store = browserLocalStore();
    expect(() => store.set('a', '1')).not.toThrow();
    expect(store.get('a')).toBe('1');
    expect(store.persistent).toBe(false);
  });

  it('falls back to memory when window is undefined', () => {
    vi.stubGlobal('window', undefined);
    const store = browserSessionStore();
    expect(() => store.set('a', '1')).not.toThrow();
    expect(store.get('a')).toBe('1');
    expect(store.persistent).toBe(false);
  });

  // The identifier `window` does not exist at all in a plain Node environment (a ReferenceError, not a TypeError).
  it.skipIf(typeof window !== 'undefined')('falls back to memory when the window global does not exist', () => {
    for (const store of [browserLocalStore(), browserSessionStore()]) {
      expect(() => store.set('a', '1')).not.toThrow();
      expect(store.get('a')).toBe('1');
      expect(store.persistent).toBe(false);
    }
  });

  it('every call creates an independent store', () => {
    vi.stubGlobal('window', undefined);
    const first = browserLocalStore();
    const second = browserLocalStore();
    first.set('a', '1');
    expect(second.get('a')).toBeNull();
  });
});

describe('storage: readJson and writeJson', () => {
  it('reads null for a key that is not there', () => {
    expect(readJson(createMemoryStore(), 'missing')).toBeNull();
  });

  cases<[string]>(
    [['{oops'], ['{"a":'], [''], ['undefined'], ['not json'], ["{'a':1}"], ['[1,2'], ['NaN']],
    (raw) => `reads null for invalid JSON ${show(raw)}`,
    (raw) => {
      const store = createMemoryStore();
      store.set('k', raw);
      expect(readJson(store, 'k')).toBeNull();
    },
  );

  cases<[string, unknown]>(
    [
      ['{"a":1}', { a: 1 }],
      ['[1,2,3]', [1, 2, 3]],
      ['"text"', 'text'],
      ['42', 42],
      ['true', true],
      ['false', false],
      ['0', 0],
      ['""', ''],
      ['null', null],
    ],
    (raw) => `parses valid JSON ${show(raw)}`,
    (raw, expected) => {
      const store = createMemoryStore();
      store.set('k', raw);
      expect(readJson(store, 'k')).toEqual(expected);
    },
  );

  cases<[unknown]>(
    [
      [{ a: 1, b: [true, null, 'x'] }],
      [[1, 2, 3]],
      ['text'],
      [42],
      [true],
      [false],
      [0],
      [''],
      [{ nested: { deep: { ok: 'ü ✓ 日本' } } }],
      [{}],
      [[]],
    ],
    (value) => `writeJson then readJson round-trips ${show(value)}`,
    (value) => {
      const store = createMemoryStore();
      writeJson(store, 'k', value);
      expect(readJson(store, 'k')).toEqual(value);
    },
  );

  it('writeJson stores the JSON text under the key', () => {
    const store = createMemoryStore();
    writeJson(store, 'k', { a: 1 });
    expect(store.get('k')).toBe('{"a":1}');
  });

  it('writeJson overwrites the previous value', () => {
    const store = createMemoryStore();
    writeJson(store, 'k', { a: 1 });
    writeJson(store, 'k', { b: 2 });
    expect(readJson(store, 'k')).toEqual({ b: 2 });
  });

  it('writing undefined reads back as null (nothing usable is stored)', () => {
    const store = createMemoryStore();
    writeJson(store, 'k', undefined);
    expect(readJson(store, 'k')).toBeNull();
  });

  it('round-trips through a store whose storage is unusable', () => {
    const store = createSafeStore(() => null);
    writeJson(store, 'k', { a: [1, 2] });
    expect(readJson(store, 'k')).toEqual({ a: [1, 2] });
  });
});

// ===========================================================================
// profile.ts
// ===========================================================================

const playerNames = (count: number): string[] =>
  Array.from({ length: count }, (_, i) => `Player${String(i + 1).padStart(2, '0')}`);

const avatarAt = (i: number): AvatarId => AVATAR_IDS[i % AVATAR_IDS.length] ?? 'fox';

function rememberAll(store: KeyValueStore, names: readonly string[]): void {
  names.forEach((name, i) => rememberPlayer(store, name, avatarAt(i)));
}

/** How many of `names` the store can still give an avatar for (independent of how the map is persisted). */
const rememberedCount = (store: KeyValueStore, names: readonly string[]): number =>
  names.filter((name) => avatarForName(store, name) !== null).length;

describe('profile: constants and isAvatarId', () => {
  it('lists exactly the eight avatars', () => {
    expect([...AVATAR_IDS]).toEqual(['fox', 'owl', 'cat', 'bear', 'robot', 'alien', 'astronaut', 'dino']);
  });

  it('has a non-empty label for default and for every avatar, and for nothing else', () => {
    expect(Object.keys(AVATAR_LABELS).sort()).toEqual(['default', ...AVATAR_IDS].sort());
    for (const label of Object.values(AVATAR_LABELS)) {
      expect(typeof label).toBe('string');
      expect(label.trim()).not.toBe('');
    }
  });

  it('uses stable storage keys (changing them would forget every returning player)', () => {
    expect(KEY_LAST_PLAYER).toBe('numberQuest.lastPlayer');
    expect(KEY_AVATARS).toBe('numberQuest.avatars');
  });

  cases<[string]>(
    [['default'], ['fox'], ['owl'], ['cat'], ['bear'], ['robot'], ['alien'], ['astronaut'], ['dino']],
    (id) => `accepts ${show(id)}`,
    (id) => {
      expect(isAvatarId(id)).toBe(true);
    },
  );

  cases<[unknown]>(
    [
      ['Fox'],
      ['FOX'],
      [' fox'],
      ['fox '],
      [''],
      ['unknown'],
      ['starter'],
      ['constructor'],
      ['__proto__'],
      ['toString'],
      ['length'],
      ['0'],
      [null],
      [undefined],
      [0],
      [1],
      [true],
      [{}],
      [['fox']],
      [{ id: 'fox' }],
    ],
    (value) => `rejects ${show(value)}`,
    (value) => {
      expect(isAvatarId(value)).toBe(false);
    },
  );
});

describe('profile: rememberPlayer and loadLastPlayer', () => {
  it('loads null from an empty store', () => {
    expect(loadLastPlayer(createMemoryStore())).toBeNull();
  });

  it('round-trips the name and avatar', () => {
    const store = createMemoryStore();
    rememberPlayer(store, 'Aiko', 'fox');
    expect(loadLastPlayer(store)).toEqual({ name: 'Aiko', avatar: 'fox' });
  });

  cases<[AvatarId]>(
    [['default'], ['fox'], ['owl'], ['cat'], ['bear'], ['robot'], ['alien'], ['astronaut'], ['dino']],
    (avatar) => `round-trips the ${show(avatar)} avatar`,
    (avatar) => {
      const store = createMemoryStore();
      rememberPlayer(store, 'Aiko', avatar);
      expect(loadLastPlayer(store)?.avatar).toBe(avatar);
    },
  );

  it('keeps the name as typed (only the avatar lookup ignores case)', () => {
    const store = createMemoryStore();
    rememberPlayer(store, 'AIKO', 'owl');
    expect(loadLastPlayer(store)?.name).toBe('AIKO');
  });

  it('keeps names with spaces and non-Latin letters intact', () => {
    const store = createMemoryStore();
    rememberPlayer(store, 'Ana María 日本', 'cat');
    expect(loadLastPlayer(store)).toEqual({ name: 'Ana María 日本', avatar: 'cat' });
  });

  it('the most recently remembered player replaces the last player', () => {
    const store = createMemoryStore();
    rememberPlayer(store, 'Aiko', 'fox');
    rememberPlayer(store, 'Ben', 'owl');
    expect(loadLastPlayer(store)).toEqual({ name: 'Ben', avatar: 'owl' });
  });

  it('stores the last player as a small JSON object with just the name and avatar', () => {
    const store = createMemoryStore();
    rememberPlayer(store, 'Aiko', 'fox');
    expect(JSON.parse(store.get(KEY_LAST_PLAYER) ?? 'null')).toEqual({ name: 'Aiko', avatar: 'fox' });
  });

  it('works with a store that cannot persist (memory fallback)', () => {
    const store = createSafeStore(() => null);
    rememberPlayer(store, 'Aiko', 'robot');
    expect(loadLastPlayer(store)).toEqual({ name: 'Aiko', avatar: 'robot' });
    expect(avatarForName(store, 'aiko')).toBe('robot');
  });

  it('does not throw when the browser refuses the write (full quota), and the values stay readable', () => {
    const backend = fakeStorage();
    backend.fail.set = true;
    const store = createSafeStore(() => backend);
    expect(() => rememberPlayer(store, 'Aiko', 'dino')).not.toThrow();
    expect(loadLastPlayer(store)).toEqual({ name: 'Aiko', avatar: 'dino' });
    expect(avatarForName(store, 'AIKO')).toBe('dino');
  });

  it('loads null when the stored JSON is corrupt', () => {
    const store = createMemoryStore();
    store.set(KEY_LAST_PLAYER, '{"name":"Aiko","avatar":');
    expect(loadLastPlayer(store)).toBeNull();
  });

  cases<[string]>(
    [['null'], ['42'], ['"Aiko"'], ['true'], ['[]'], ['["Aiko","fox"]'], ['{}']],
    (raw) => `loads null when the stored value is ${show(raw)} (not a player object)`,
    (raw) => {
      const store = createMemoryStore();
      store.set(KEY_LAST_PLAYER, raw);
      expect(loadLastPlayer(store)).toBeNull();
    },
  );

  cases<[string]>(
    [
      ['{"avatar":"fox"}'],
      ['{"name":"","avatar":"fox"}'],
      ['{"name":"   ","avatar":"fox"}'],
      ['{"name":"\\t\\n","avatar":"fox"}'],
      ['{"name":42,"avatar":"fox"}'],
      ['{"name":null,"avatar":"fox"}'],
      ['{"name":["Aiko"],"avatar":"fox"}'],
    ],
    (raw) => `loads null when the name is missing, blank or not a string: ${show(raw)}`,
    (raw) => {
      const store = createMemoryStore();
      store.set(KEY_LAST_PLAYER, raw);
      expect(loadLastPlayer(store)).toBeNull();
    },
  );

  cases<[string]>(
    [
      ['{"name":"Aiko"}'],
      ['{"name":"Aiko","avatar":"unicorn"}'],
      ['{"name":"Aiko","avatar":"FOX"}'],
      ['{"name":"Aiko","avatar":7}'],
      ['{"name":"Aiko","avatar":null}'],
      ['{"name":"Aiko","avatar":""}'],
    ],
    (raw) => `falls back to the default avatar when the stored avatar is unusable: ${show(raw)}`,
    (raw) => {
      const store = createMemoryStore();
      store.set(KEY_LAST_PLAYER, raw);
      expect(loadLastPlayer(store)).toEqual({ name: 'Aiko', avatar: 'default' });
    },
  );
});

describe('profile: avatarForName', () => {
  it('returns null from an empty store', () => {
    expect(avatarForName(createMemoryStore(), 'Aiko')).toBeNull();
  });

  it('returns the avatar remembered for the name', () => {
    const store = createMemoryStore();
    rememberPlayer(store, 'Aiko', 'fox');
    expect(avatarForName(store, 'Aiko')).toBe('fox');
  });

  cases<[string]>(
    [['aiko'], ['AIKO'], ['aIkO'], ['Aiko']],
    (typed) => `finds the avatar for "Aiko" when ${show(typed)} is typed (case-insensitive)`,
    (typed) => {
      const store = createMemoryStore();
      rememberPlayer(store, 'Aiko', 'fox');
      expect(avatarForName(store, typed)).toBe('fox');
    },
  );

  it('finds an avatar remembered as lower case when the name is typed with capitals', () => {
    const store = createMemoryStore();
    rememberPlayer(store, 'aiko', 'owl');
    expect(avatarForName(store, 'Aiko')).toBe('owl');
  });

  it('treats "Aiko" and "aiko" as the same entry: the later avatar replaces the earlier one', () => {
    const store = createMemoryStore();
    rememberPlayer(store, 'Aiko', 'fox');
    rememberPlayer(store, 'aiko', 'owl');
    expect(avatarForName(store, 'AIKO')).toBe('owl');
    expect(avatarForName(store, 'Aiko')).toBe('owl');
  });

  it('persists one lower-case key per player in the avatar map', () => {
    const store = createMemoryStore();
    rememberPlayer(store, 'Aiko', 'fox');
    rememberPlayer(store, 'AIKO', 'owl');
    rememberPlayer(store, 'Ben', 'cat');
    expect(readJson(store, KEY_AVATARS)).toEqual({ aiko: 'owl', ben: 'cat' });
  });

  it('keeps different names apart', () => {
    const store = createMemoryStore();
    rememberPlayer(store, 'Aiko', 'fox');
    rememberPlayer(store, 'Ben', 'owl');
    expect(avatarForName(store, 'Aiko')).toBe('fox');
    expect(avatarForName(store, 'Ben')).toBe('owl');
  });

  it('returns null for a name that was never remembered', () => {
    const store = createMemoryStore();
    rememberPlayer(store, 'Aiko', 'fox');
    expect(avatarForName(store, 'Ben')).toBeNull();
  });

  it('does not treat a longer or shorter name as the same player', () => {
    const store = createMemoryStore();
    rememberPlayer(store, 'Aiko', 'fox');
    expect(avatarForName(store, 'Aik')).toBeNull();
    expect(avatarForName(store, 'Aikoo')).toBeNull();
  });

  it('matches a name written with a combining accent to the precomposed one', () => {
    const store = createMemoryStore();
    rememberPlayer(store, 'Zoë', 'cat'); // "Zoë" as one character
    expect(avatarForName(store, 'Zoë')).toBe('cat'); // "Zoë" as e + combining diaeresis
  });

  it('remembers the "default" avatar too', () => {
    const store = createMemoryStore();
    rememberPlayer(store, 'Aiko', 'default');
    expect(avatarForName(store, 'Aiko')).toBe('default');
  });

  cases<[string]>(
    [['{"aiko":"dragon"}'], ['{"aiko":"Fox"}'], ['{"aiko":5}'], ['{"aiko":null}'], ['{"aiko":["fox"]}'], ['{"aiko":""}']],
    (raw) => `ignores an unknown avatar id in the map: ${show(raw)}`,
    (raw) => {
      const store = createMemoryStore();
      store.set(KEY_AVATARS, raw);
      expect(avatarForName(store, 'Aiko')).toBeNull();
    },
  );

  cases<[string]>(
    [['{oops'], ['null'], ['[]'], ['42'], ['"fox"'], ['true'], ['']],
    (raw) => `returns null when the stored map is not usable: ${show(raw)}`,
    (raw) => {
      const store = createMemoryStore();
      store.set(KEY_AVATARS, raw);
      expect(avatarForName(store, 'Aiko')).toBeNull();
    },
  );

  cases<[string]>(
    [['constructor'], ['__proto__'], ['hasownproperty'], ['valueOf']],
    (name) => `a name that looks like an Object member (${show(name)}) is simply not found`,
    (name) => {
      const store = createMemoryStore();
      store.set(KEY_AVATARS, '{}');
      expect(avatarForName(store, name)).toBeNull();
    },
  );

  it('can remember an avatar for a name such as "constructor" without confusing it with Object members', () => {
    const store = createMemoryStore();
    rememberPlayer(store, 'constructor', 'owl');
    expect(avatarForName(store, 'Constructor')).toBe('owl');
  });
});

describe('profile: rememberPlayer and the saved avatar map', () => {
  it('saves a new entry when the stored map is corrupt', () => {
    const store = createMemoryStore();
    store.set(KEY_AVATARS, '{oops');
    rememberPlayer(store, 'Aiko', 'fox');
    expect(avatarForName(store, 'Aiko')).toBe('fox');
  });

  cases<[string]>(
    [['null'], ['"text"'], ['42'], ['true']],
    (raw) => `saves a new entry when the stored map is the wrong kind of JSON: ${show(raw)}`,
    (raw) => {
      const store = createMemoryStore();
      store.set(KEY_AVATARS, raw);
      rememberPlayer(store, 'Aiko', 'robot');
      expect(avatarForName(store, 'Aiko')).toBe('robot');
    },
  );

  it('keeps earlier entries when a new name is added', () => {
    const store = createMemoryStore();
    rememberPlayer(store, 'Aiko', 'fox');
    rememberPlayer(store, 'Ben', 'owl');
    rememberPlayer(store, 'Cleo', 'dino');
    expect(['Aiko', 'Ben', 'Cleo'].map((name) => avatarForName(store, name))).toEqual(['fox', 'owl', 'dino']);
  });

  it('keeps every name while there are 20 or fewer', () => {
    const store = createMemoryStore();
    const names = playerNames(20);
    rememberAll(store, names);
    expect(rememberedCount(store, names)).toBe(20);
    names.forEach((name, i) => expect(avatarForName(store, name)).toBe(avatarAt(i)));
  });

  it('drops only the oldest name when a 21st is remembered', () => {
    const store = createMemoryStore();
    const names = playerNames(21);
    rememberAll(store, names);
    expect(rememberedCount(store, names)).toBe(20);
    expect(avatarForName(store, 'Player01')).toBeNull();
    names.slice(1).forEach((name, i) => expect(avatarForName(store, name)).toBe(avatarAt(i + 1)));
  });

  it('keeps the 20 newest of 25 names', () => {
    const store = createMemoryStore();
    const names = playerNames(25);
    rememberAll(store, names);
    expect(rememberedCount(store, names)).toBe(20);
    names.slice(0, 5).forEach((name) => expect(avatarForName(store, name)).toBeNull());
    names.slice(5).forEach((name, i) => expect(avatarForName(store, name)).toBe(avatarAt(i + 5)));
  });

  it('never keeps more than 20 names however many are remembered', () => {
    const store = createMemoryStore();
    const names = playerNames(60);
    rememberAll(store, names);
    expect(rememberedCount(store, names)).toBe(20);
  });

  it('always keeps the name that was just remembered', () => {
    const store = createMemoryStore();
    for (const [i, name] of playerNames(30).entries()) {
      rememberPlayer(store, name, avatarAt(i));
      expect(avatarForName(store, name)).toBe(avatarAt(i));
    }
  });

  it('changing the avatar of a name already in a full map does not evict anyone', () => {
    const store = createMemoryStore();
    const names = playerNames(20);
    rememberAll(store, names);
    rememberPlayer(store, 'Player20', 'dino');
    expect(rememberedCount(store, names)).toBe(20);
    expect(avatarForName(store, 'Player20')).toBe('dino');
    expect(avatarForName(store, 'Player01')).toBe(avatarAt(0));
  });

  it('a digits-only name is a valid username', () => {
    expect(validateUsername('42').ok).toBe(true);
    expect(validateUsername('2024').ok).toBe(true);
  });

  it('keeps a digits-only name while there is room for it', () => {
    const store = createMemoryStore();
    rememberAll(store, playerNames(5));
    rememberPlayer(store, '42', 'robot');
    expect(avatarForName(store, '42')).toBe('robot');
  });

  it('keeps the newest name even when it is made only of digits and the map is full', () => {
    const store = createMemoryStore();
    const names = playerNames(20);
    rememberAll(store, names);
    rememberPlayer(store, '42', 'robot');
    expect(avatarForName(store, '42')).toBe('robot');
    expect(rememberedCount(store, [...names, '42'])).toBe(20);
  });

  it('evicts the oldest name, not a newer digits-only name, when the map is full', () => {
    const store = createMemoryStore();
    rememberAll(store, playerNames(19));
    rememberPlayer(store, '2024', 'alien'); // 20th name, newest so far
    rememberPlayer(store, 'Zed', 'bear'); // 21st name: Player01 is the oldest and should go
    expect(avatarForName(store, 'Player01')).toBeNull();
    expect(avatarForName(store, '2024')).toBe('alien');
    expect(avatarForName(store, 'Zed')).toBe('bear');
  });
});

// ===========================================================================
// theme.ts
// ===========================================================================

describe('theme: parseTheme', () => {
  cases<[unknown, Theme | null]>(
    [
      ['light', 'light'],
      ['dark', 'dark'],
      ['Dark', null],
      ['LIGHT', null],
      [' dark', null],
      ['dark ', null],
      ['', null],
      ['auto', null],
      ['system', null],
      [null, null],
      [undefined, null],
      [1, null],
      [true, null],
      [{}, null],
      [['dark'], null],
    ],
    (value, expected) => `${show(value)} -> ${show(expected)}`,
    (value, expected) => {
      expect(parseTheme(value)).toBe(expected);
    },
  );
});

describe('theme: resolveTheme', () => {
  cases<[unknown, boolean, Theme]>(
    [
      ['dark', false, 'dark'], // a saved choice beats the system...
      ['light', true, 'light'], // ...in both directions
      ['dark', true, 'dark'],
      ['light', false, 'light'],
      [null, true, 'dark'], // nothing saved: the system decides
      [null, false, 'light'],
      [undefined, true, 'dark'],
      [undefined, false, 'light'],
      ['sepia', true, 'dark'], // an invalid saved value is ignored
      ['sepia', false, 'light'],
      ['', true, 'dark'],
      ['DARK', false, 'light'],
      [42, true, 'dark'],
      [{}, false, 'light'],
    ],
    (stored, prefersDark, expected) => `saved ${show(stored)}, system dark=${prefersDark} -> ${expected}`,
    (stored, prefersDark, expected) => {
      expect(resolveTheme(stored, prefersDark)).toBe(expected);
    },
  );
});

describe('theme: otherTheme and constants', () => {
  it('light -> dark', () => {
    expect(otherTheme('light')).toBe('dark');
  });

  it('dark -> light', () => {
    expect(otherTheme('dark')).toBe('light');
  });

  it('applying it twice returns the original theme', () => {
    expect(otherTheme(otherTheme('light'))).toBe('light');
    expect(otherTheme(otherTheme('dark'))).toBe('dark');
  });

  it('stores the choice under numberQuest.theme (theme-init.ts reads the same key)', () => {
    expect(THEME_KEY).toBe('numberQuest.theme');
  });

  it('has a hex colour for each theme and the dark one is darker', () => {
    const brightness = (hex: string) => {
      const n = Number.parseInt(hex.slice(1), 16);
      return ((n >> 16) & 255) + ((n >> 8) & 255) + (n & 255);
    };
    expect(THEME_COLORS.light).toMatch(/^#[0-9a-f]{6}$/i);
    expect(THEME_COLORS.dark).toMatch(/^#[0-9a-f]{6}$/i);
    expect(brightness(THEME_COLORS.dark)).toBeLessThan(brightness(THEME_COLORS.light));
  });
});

/** Hand-written fakes for Document and Window, enough for createThemeController. */
function themeHarness(options: { systemDark?: boolean; withMeta?: boolean } = {}) {
  const { systemDark = false, withMeta = true } = options;
  const classes = new Set<string>();
  const attrs = new Map<string, string>();
  const meta = withMeta ? { content: null as string | null } : null;
  const timers: { fn: () => void; ms: number }[] = [];
  const queries: string[] = [];
  const selectors: string[] = [];
  const changeHandlers: ((event: { matches: boolean }) => void)[] = [];

  const doc = {
    documentElement: {
      classList: {
        add: (name: string) => void classes.add(name),
        remove: (name: string) => void classes.delete(name),
      },
      setAttribute: (name: string, value: string) => void attrs.set(name, value),
    },
    querySelector: (selector: string) => {
      selectors.push(selector);
      if (!meta || selector !== 'meta[name="theme-color"]') return null;
      return {
        setAttribute: (name: string, value: string) => {
          if (name === 'content') meta.content = value;
        },
      };
    },
  } as unknown as Document;

  const win = {
    matchMedia: (query: string) => {
      queries.push(query);
      return {
        matches: systemDark,
        addEventListener: (type: string, handler: (event: { matches: boolean }) => void) => {
          if (type === 'change') changeHandlers.push(handler);
        },
      };
    },
    setTimeout: (fn: () => void, ms: number) => {
      timers.push({ fn, ms });
      return timers.length;
    },
  } as unknown as Window;

  return {
    doc,
    win,
    classes,
    attrs,
    meta,
    timers,
    queries,
    selectors,
    /** Simulates the operating system switching between its light and dark modes. */
    systemChange: (matches: boolean) => {
      for (const handler of changeHandlers) handler({ matches });
    },
    /** Runs every timer that was scheduled through the fake window. */
    runTimers: () => {
      for (const timer of timers.splice(0)) timer.fn();
    },
  };
}

function setupTheme(options: { systemDark?: boolean; stored?: string; withMeta?: boolean } = {}) {
  const store = createMemoryStore();
  if (options.stored !== undefined) store.set(THEME_KEY, options.stored);
  const harness = themeHarness({ systemDark: options.systemDark, withMeta: options.withMeta });
  const controller = createThemeController(store, harness.doc, harness.win);
  return { store, controller, ...harness };
}

describe('theme: createThemeController start-up', () => {
  cases<[string, boolean, string | undefined, Theme]>(
    [
      ['nothing stored, system light', false, undefined, 'light'],
      ['nothing stored, system dark', true, undefined, 'dark'],
      ['stored light beats a dark system', true, 'light', 'light'],
      ['stored dark beats a light system', false, 'dark', 'dark'],
      ['stored light, system light', false, 'light', 'light'],
      ['stored dark, system dark', true, 'dark', 'dark'],
      ['an invalid stored value is ignored (system dark)', true, 'sepia', 'dark'],
      ['an invalid stored value is ignored (system light)', false, 'sepia', 'light'],
      ['an empty stored value is ignored', true, '', 'dark'],
      ['a stored value in the wrong case is ignored', true, 'LIGHT', 'dark'],
    ],
    (title) => `starts with the right theme: ${title}`,
    (_title, systemDark, stored, expected) => {
      const { controller, attrs } = setupTheme({ systemDark, stored });
      expect(controller.current).toBe(expected);
      expect(attrs.get('data-theme')).toBe(expected);
    },
  );

  it('asks the window for the dark colour-scheme preference', () => {
    const { queries } = setupTheme();
    expect(queries).toContain('(prefers-color-scheme: dark)');
  });

  it('sets the theme-color meta tag to the colour of the starting theme', () => {
    const light = setupTheme({ systemDark: false });
    expect(light.meta?.content).toBe(THEME_COLORS.light);
    const dark = setupTheme({ systemDark: true });
    expect(dark.meta?.content).toBe(THEME_COLORS.dark);
  });

  it('looks up the theme-color meta tag by name', () => {
    const { selectors } = setupTheme();
    expect(selectors).toContain('meta[name="theme-color"]');
  });

  it('does not animate the first paint (no switching class, no timer)', () => {
    const { classes, timers } = setupTheme({ systemDark: true });
    expect(classes.has('theme-switching')).toBe(false);
    expect(timers).toHaveLength(0);
  });

  it('does not store anything just for starting (the system theme is not a choice)', () => {
    const { store } = setupTheme({ systemDark: true });
    expect(store.get(THEME_KEY)).toBeNull();
  });

  it('keeps an invalid stored value as it is rather than overwriting it', () => {
    const { store } = setupTheme({ stored: 'sepia' });
    expect(store.get(THEME_KEY)).toBe('sepia');
  });

  it('works on a page that has no theme-color meta tag', () => {
    expect(() => setupTheme({ withMeta: false })).not.toThrow();
    expect(setupTheme({ withMeta: false, systemDark: true }).attrs.get('data-theme')).toBe('dark');
  });
});

describe('theme: createThemeController toggle', () => {
  it('flips light to dark and returns the new theme', () => {
    const { controller } = setupTheme({ systemDark: false });
    expect(controller.toggle()).toBe('dark');
    expect(controller.current).toBe('dark');
  });

  it('flips dark to light and returns the new theme', () => {
    const { controller } = setupTheme({ systemDark: true });
    expect(controller.toggle()).toBe('light');
    expect(controller.current).toBe('light');
  });

  it('flips back on the second toggle', () => {
    const { controller } = setupTheme({ systemDark: false });
    controller.toggle();
    expect(controller.toggle()).toBe('light');
    expect(controller.current).toBe('light');
  });

  it('starts from the stored theme, not from the system theme', () => {
    const { controller } = setupTheme({ systemDark: false, stored: 'dark' });
    expect(controller.toggle()).toBe('light');
  });

  it('stores the choice under numberQuest.theme', () => {
    const { controller, store } = setupTheme({ systemDark: false });
    controller.toggle();
    expect(store.get('numberQuest.theme')).toBe('dark');
  });

  it('stores the latest choice after repeated toggles', () => {
    const { controller, store } = setupTheme({ systemDark: false });
    controller.toggle();
    controller.toggle();
    controller.toggle();
    expect(store.get(THEME_KEY)).toBe('dark');
  });

  it('sets data-theme to the new theme', () => {
    const { controller, attrs } = setupTheme({ systemDark: false });
    controller.toggle();
    expect(attrs.get('data-theme')).toBe('dark');
    controller.toggle();
    expect(attrs.get('data-theme')).toBe('light');
  });

  it('updates the theme-color meta tag', () => {
    const { controller, meta } = setupTheme({ systemDark: false });
    controller.toggle();
    expect(meta?.content).toBe(THEME_COLORS.dark);
    controller.toggle();
    expect(meta?.content).toBe(THEME_COLORS.light);
  });

  it('adds the theme-switching class and removes it again after 400 ms', () => {
    const { controller, classes, timers, runTimers } = setupTheme();
    controller.toggle();
    expect(classes.has('theme-switching')).toBe(true);
    expect(timers).toHaveLength(1);
    expect(timers[0]?.ms).toBe(400);
    runTimers();
    expect(classes.has('theme-switching')).toBe(false);
  });

  it('works without a theme-color meta tag', () => {
    const { controller, attrs } = setupTheme({ withMeta: false });
    expect(() => controller.toggle()).not.toThrow();
    expect(attrs.get('data-theme')).toBe('dark');
  });
});

describe('theme: createThemeController listeners', () => {
  it('does not call a listener when it is registered', () => {
    const { controller } = setupTheme();
    const listener = vi.fn();
    controller.onChange(listener);
    expect(listener).not.toHaveBeenCalled();
  });

  it('calls a listener once per toggle with the new theme', () => {
    const { controller } = setupTheme({ systemDark: false });
    const listener = vi.fn();
    controller.onChange(listener);
    controller.toggle();
    controller.toggle();
    expect(listener.mock.calls).toEqual([['dark'], ['light']]);
  });

  it('calls every listener, in the order they were registered', () => {
    const { controller } = setupTheme({ systemDark: false });
    const calls: string[] = [];
    controller.onChange((theme) => calls.push(`first:${theme}`));
    controller.onChange((theme) => calls.push(`second:${theme}`));
    controller.toggle();
    expect(calls).toEqual(['first:dark', 'second:dark']);
  });

  it('stops calling a listener once its unsubscribe function has been called, and leaves the others alone', () => {
    const { controller } = setupTheme({ systemDark: false });
    const leaving = vi.fn();
    const staying = vi.fn();
    const stopLeaving = controller.onChange(leaving);
    controller.onChange(staying);

    controller.toggle();
    stopLeaving();
    controller.toggle();

    expect(leaving.mock.calls).toEqual([['dark']]);
    expect(staying.mock.calls).toEqual([['dark'], ['light']]);
  });

  it('can be unsubscribed twice, and a listener can leave while the listeners are being called', () => {
    const { controller } = setupTheme({ systemDark: false });
    const later = vi.fn();
    const stopFirst = controller.onChange(() => stopFirst());
    controller.onChange(later);

    expect(() => controller.toggle()).not.toThrow();
    expect(() => stopFirst()).not.toThrow();
    expect(later).toHaveBeenCalledTimes(1);
    controller.toggle();
    expect(later).toHaveBeenCalledTimes(2);
  });

  it('does not call a listener that an earlier listener unsubscribed during the same change', () => {
    const { controller } = setupTheme({ systemDark: false });
    const victim = vi.fn();
    let stopVictim = () => {};
    controller.onChange(() => stopVictim());
    stopVictim = controller.onChange(victim);

    controller.toggle();
    expect(victim).not.toHaveBeenCalled();
  });

  it('the attribute is already updated when a listener runs', () => {
    const { controller, attrs } = setupTheme({ systemDark: false });
    let seen: string | undefined;
    controller.onChange(() => {
      seen = attrs.get('data-theme');
    });
    controller.toggle();
    expect(seen).toBe('dark');
  });
});

describe('theme: createThemeController follows the system only while nothing is stored', () => {
  it('follows a switch to dark', () => {
    const { controller, attrs, systemChange } = setupTheme({ systemDark: false });
    systemChange(true);
    expect(controller.current).toBe('dark');
    expect(attrs.get('data-theme')).toBe('dark');
  });

  it('follows a switch back to light', () => {
    const { controller, systemChange } = setupTheme({ systemDark: true });
    systemChange(false);
    expect(controller.current).toBe('light');
  });

  it('follows several changes in a row', () => {
    const { controller, systemChange } = setupTheme({ systemDark: false });
    systemChange(true);
    systemChange(false);
    systemChange(true);
    expect(controller.current).toBe('dark');
  });

  it('updates the theme-color meta tag', () => {
    const { meta, systemChange } = setupTheme({ systemDark: false });
    systemChange(true);
    expect(meta?.content).toBe(THEME_COLORS.dark);
  });

  it('does not store the system theme as if the player had chosen it', () => {
    const { store, systemChange } = setupTheme({ systemDark: false });
    systemChange(true);
    expect(store.get(THEME_KEY)).toBeNull();
  });

  it('calls the listeners', () => {
    const { systemChange, controller } = setupTheme({ systemDark: false });
    const listener = vi.fn();
    controller.onChange(listener);
    systemChange(true);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith('dark');
  });

  it('animates the switch (class added, removed after 400 ms)', () => {
    const { systemChange, classes, timers, runTimers } = setupTheme({ systemDark: false });
    systemChange(true);
    expect(classes.has('theme-switching')).toBe(true);
    expect(timers.map((timer) => timer.ms)).toEqual([400]);
    runTimers();
    expect(classes.has('theme-switching')).toBe(false);
  });

  it('stops following once the player has toggled', () => {
    const { controller, attrs, systemChange } = setupTheme({ systemDark: false });
    controller.toggle(); // light -> dark, remembered
    systemChange(false);
    expect(controller.current).toBe('dark');
    expect(attrs.get('data-theme')).toBe('dark');
  });

  it('does not call listeners for a system change that is ignored', () => {
    const { controller, systemChange } = setupTheme({ systemDark: false });
    controller.toggle();
    const listener = vi.fn();
    controller.onChange(listener);
    systemChange(true);
    systemChange(false);
    expect(listener).not.toHaveBeenCalled();
  });

  it('ignores system changes when a valid theme was already stored at start-up', () => {
    const { controller, systemChange } = setupTheme({ systemDark: false, stored: 'light' });
    systemChange(true);
    expect(controller.current).toBe('light');
  });

  it('follows system changes when the stored value is invalid', () => {
    const { controller, systemChange } = setupTheme({ systemDark: false, stored: 'sepia' });
    systemChange(true);
    expect(controller.current).toBe('dark');
  });

  it('follows the system again if the stored choice is removed later', () => {
    const { controller, store, systemChange } = setupTheme({ systemDark: false });
    controller.toggle(); // stored: dark
    store.remove(THEME_KEY);
    systemChange(false);
    expect(controller.current).toBe('light');
  });
});

describe('theme: createThemeController across page loads and broken storage', () => {
  it('a toggled choice is the starting theme of the next page load', () => {
    const store = createMemoryStore();
    const first = themeHarness({ systemDark: false });
    createThemeController(store, first.doc, first.win).toggle(); // light -> dark, remembered

    const reload = themeHarness({ systemDark: false });
    const controller = createThemeController(store, reload.doc, reload.win);
    expect(controller.current).toBe('dark');
    expect(reload.attrs.get('data-theme')).toBe('dark');
  });

  it('a toggled choice also beats a different system theme on the next page load', () => {
    const store = createMemoryStore();
    const first = themeHarness({ systemDark: true });
    createThemeController(store, first.doc, first.win).toggle(); // dark -> light, remembered

    const reload = themeHarness({ systemDark: true });
    expect(createThemeController(store, reload.doc, reload.win).current).toBe('light');
  });

  it('still toggles when the browser cannot store anything, and keeps the choice for this visit', () => {
    const store = createSafeStore(() => null);
    const { doc, win, systemChange, attrs } = themeHarness({ systemDark: false });
    const controller = createThemeController(store, doc, win);
    expect(controller.toggle()).toBe('dark');
    expect(attrs.get('data-theme')).toBe('dark');
    systemChange(false); // the choice is held in memory, so the system no longer decides
    expect(controller.current).toBe('dark');
  });

  it('still toggles when the browser refuses to store the choice (full quota)', () => {
    const backend = fakeStorage();
    backend.fail.set = true;
    const store = createSafeStore(() => backend);
    const { doc, win } = themeHarness({ systemDark: false });
    const controller = createThemeController(store, doc, win);
    expect(() => controller.toggle()).not.toThrow();
    expect(controller.current).toBe('dark');
    expect(store.get(THEME_KEY)).toBe('dark');
  });
});

// ===========================================================================
// motion.ts: pure maths
// ===========================================================================

describe('motion: clamp01', () => {
  cases<[number, number]>(
    [
      [0, 0],
      [1, 1],
      [0.5, 0.5],
      [0.3, 0.3],
      [-0.0001, 0],
      [-1, 0],
      [-1000, 0],
      [1.0001, 1],
      [2, 1],
      [1000, 1],
      [Number.POSITIVE_INFINITY, 1],
      [Number.NEGATIVE_INFINITY, 0],
    ],
    (input, expected) => `clamp01(${input}) = ${expected}`,
    (input, expected) => {
      expect(clamp01(input)).toBe(expected);
    },
  );
});

describe('motion: easeOutCubic', () => {
  it('starts at 0 and ends at 1', () => {
    expect(easeOutCubic(0)).toBe(0);
    expect(easeOutCubic(1)).toBe(1);
  });

  // 1 - (1 - t)^3
  cases<[number, number]>(
    [
      [0.1, 0.271], // 1 - 0.9^3  = 1 - 0.729
      [0.25, 0.578125], // 1 - 0.75^3 = 1 - 0.421875
      [0.5, 0.875], // 1 - 0.5^3  = 1 - 0.125
      [0.75, 0.984375], // 1 - 0.25^3 = 1 - 0.015625
    ],
    (t, expected) => `easeOutCubic(${t}) = ${expected}`,
    (t, expected) => {
      expect(easeOutCubic(t)).toBeCloseTo(expected, 10);
    },
  );

  it('clamps input below 0 to the start and above 1 to the end', () => {
    expect(easeOutCubic(-0.5)).toBe(0);
    expect(easeOutCubic(-100)).toBe(0);
    expect(easeOutCubic(1.5)).toBe(1);
    expect(easeOutCubic(100)).toBe(1);
  });

  it('never decreases as t grows', () => {
    let previous = easeOutCubic(0);
    for (let step = 1; step <= 200; step++) {
      const value = easeOutCubic(step / 200);
      expect(value).toBeGreaterThanOrEqual(previous);
      previous = value;
    }
  });

  it('stays within 0..1', () => {
    for (let step = -20; step <= 220; step++) {
      const value = easeOutCubic(step / 200);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(1);
    }
  });

  it('runs ahead of a straight line (it eases out)', () => {
    for (const t of [0.05, 0.25, 0.5, 0.75, 0.95]) expect(easeOutCubic(t)).toBeGreaterThan(t);
  });
});

describe('motion: easeInOutCubic', () => {
  it('starts at 0 and ends at 1', () => {
    expect(easeInOutCubic(0)).toBe(0);
    expect(easeInOutCubic(1)).toBe(1);
  });

  // t < 0.5: 4t^3      t >= 0.5: 1 - (-2t + 2)^3 / 2
  cases<[number, number]>(
    [
      [0.1, 0.004], // 4 x 0.001
      [0.25, 0.0625], // 4 x 0.015625
      [0.4, 0.256], // 4 x 0.064
      [0.5, 0.5], // 1 - 1^3 / 2
      [0.6, 0.744], // 1 - 0.8^3 / 2 = 1 - 0.256
      [0.75, 0.9375], // 1 - 0.5^3 / 2 = 1 - 0.0625
      [0.9, 0.996], // 1 - 0.2^3 / 2 = 1 - 0.004
    ],
    (t, expected) => `easeInOutCubic(${t}) = ${expected}`,
    (t, expected) => {
      expect(easeInOutCubic(t)).toBeCloseTo(expected, 10);
    },
  );

  it('clamps input below 0 to the start and above 1 to the end', () => {
    expect(easeInOutCubic(-0.5)).toBe(0);
    expect(easeInOutCubic(-100)).toBe(0);
    expect(easeInOutCubic(1.5)).toBe(1);
    expect(easeInOutCubic(100)).toBe(1);
  });

  it('never decreases as t grows, including across the midpoint', () => {
    let previous = easeInOutCubic(0);
    for (let step = 1; step <= 200; step++) {
      const value = easeInOutCubic(step / 200);
      expect(value).toBeGreaterThanOrEqual(previous);
      previous = value;
    }
  });

  it('is symmetric: f(t) + f(1 - t) = 1', () => {
    for (const t of [0, 0.05, 0.1, 0.25, 0.4, 0.49, 0.5, 0.51, 0.75, 0.9, 1]) {
      expect(easeInOutCubic(t) + easeInOutCubic(1 - t)).toBeCloseTo(1, 10);
    }
  });

  it('is slow at both ends (it eases in and out)', () => {
    for (const t of [0.05, 0.1, 0.25, 0.4]) expect(easeInOutCubic(t)).toBeLessThan(t);
    for (const t of [0.6, 0.75, 0.9, 0.95]) expect(easeInOutCubic(t)).toBeGreaterThan(t);
  });
});

describe('motion: countUpValue', () => {
  // Counting up from 0 to 80: easeOutCubic(1/4) = 0.578125, (1/2) = 0.875, (3/4) = 0.984375.
  cases<[string, number, number, number, number, number]>(
    [
      ['at the start', 0, 100, 0, 1000, 0],
      ['at the end', 0, 100, 1000, 1000, 100],
      ['just after the end', 0, 100, 1001, 1000, 100],
      ['well beyond the end', 0, 100, 1_000_000, 1000, 100],
      ['before the start', 0, 100, -250, 1000, 0],
      ['a quarter of the way: 80 x 0.578125 = 46.25', 0, 80, 250, 1000, 46],
      ['halfway: 80 x 0.875 = 70', 0, 80, 500, 1000, 70],
      ['three quarters: 80 x 0.984375 = 78.75', 0, 80, 750, 1000, 79],
      ['the same fractions with a different duration (100 / 400 = 1/4)', 0, 80, 100, 400, 46],
      ['rounds a fraction up: 10 + 10 x 0.875 = 18.75', 10, 20, 500, 1000, 19],
      ['rounds a fraction down: 3 + 1 x 0.271 = 3.271', 3, 4, 100, 1000, 3],
      ['starts from a non-zero value', 20, 100, 0, 1000, 20],
      ['counting down: at the start', 80, 0, 0, 1000, 80],
      ['counting down: halfway, 80 - 80 x 0.875 = 10', 80, 0, 500, 1000, 10],
      ['counting down: at the end', 80, 0, 1000, 1000, 0],
      ['counting down: beyond the end', 80, 0, 5000, 1000, 0],
      ['counting down to a positive value: 100 - 60 x 0.875 = 47.5, so 48', 100, 40, 500, 1000, 48],
      ['negative numbers: -40 + 80 x 0.875 = 30', -40, 40, 500, 1000, 30],
      ['negative numbers: at the start', -40, 40, 0, 1000, -40],
      ['negative numbers: at the end', -40, 40, 1000, 1000, 40],
      ['counting down through zero: 40 - 80 x 0.875 = -30', 40, -40, 500, 1000, -30],
      ['from equals to', 5, 5, 300, 1000, 5],
    ],
    (title) => title,
    (_title, from, to, elapsed, duration, expected) => {
      expect(countUpValue(from, to, elapsed, duration)).toBe(expected);
    },
  );

  cases<[string, number, number, number, number, number]>(
    [
      ['zero duration jumps straight to the target', 0, 100, 0, 0, 100],
      ['zero duration ignores the elapsed time', 0, 100, 500, 0, 100],
      ['a negative duration jumps straight to the target', 0, 100, 0, -5, 100],
      ['zero duration counting down', 80, 0, 0, 0, 0],
      ['a very negative duration', 7, 3, 10, -1_000_000, 3],
    ],
    (title) => title,
    (_title, from, to, elapsed, duration, expected) => {
      expect(countUpValue(from, to, elapsed, duration)).toBe(expected);
    },
  );

  it('always returns a whole number', () => {
    for (let elapsed = 0; elapsed <= 1000; elapsed += 37) {
      expect(Number.isInteger(countUpValue(0, 97, elapsed, 1000))).toBe(true);
      expect(Number.isInteger(countUpValue(97, 0, elapsed, 1000))).toBe(true);
    }
  });

  it('never decreases while counting up and stays between from and to', () => {
    let previous = 12;
    for (let elapsed = 0; elapsed <= 1200; elapsed += 25) {
      const value = countUpValue(12, 160, elapsed, 1000);
      expect(value).toBeGreaterThanOrEqual(previous);
      expect(value).toBeGreaterThanOrEqual(12);
      expect(value).toBeLessThanOrEqual(160);
      previous = value;
    }
  });

  it('never increases while counting down and stays between to and from', () => {
    let previous = 160;
    for (let elapsed = 0; elapsed <= 1200; elapsed += 25) {
      const value = countUpValue(160, 12, elapsed, 1000);
      expect(value).toBeLessThanOrEqual(previous);
      expect(value).toBeGreaterThanOrEqual(12);
      expect(value).toBeLessThanOrEqual(160);
      previous = value;
    }
  });
});

// ===========================================================================
// motion.ts: reduced motion, countUp, animate (stubbed window / element)
// ===========================================================================

/** Stubs window.matchMedia. Flip `prefs.reduced` between calls to simulate the player changing the setting. */
function stubReducedMotion(reduced: boolean) {
  const prefs = { reduced };
  const matchMedia = vi.fn((query: string) => ({ matches: prefs.reduced, media: query }));
  vi.stubGlobal('window', { matchMedia });
  return { prefs, matchMedia };
}

describe('motion: prefersReducedMotion', () => {
  it('is false when there is no window', () => {
    vi.stubGlobal('window', undefined);
    expect(prefersReducedMotion()).toBe(false);
  });

  it('is false when the window has no matchMedia', () => {
    vi.stubGlobal('window', {});
    expect(prefersReducedMotion()).toBe(false);
  });

  it('is false when matchMedia is not a function', () => {
    vi.stubGlobal('window', { matchMedia: 'nope' });
    expect(prefersReducedMotion()).toBe(false);
  });

  it('is true when the media query matches', () => {
    stubReducedMotion(true);
    expect(prefersReducedMotion()).toBe(true);
  });

  it('is false when the media query does not match', () => {
    stubReducedMotion(false);
    expect(prefersReducedMotion()).toBe(false);
  });

  it('asks for the prefers-reduced-motion: reduce query', () => {
    const { matchMedia } = stubReducedMotion(false);
    prefersReducedMotion();
    expect(matchMedia).toHaveBeenCalledWith('(prefers-reduced-motion: reduce)');
    expect(REDUCED_MOTION_QUERY).toBe('(prefers-reduced-motion: reduce)');
  });

  it('reads the setting afresh each time it is called', () => {
    const { prefs } = stubReducedMotion(false);
    expect(prefersReducedMotion()).toBe(false);
    prefs.reduced = true;
    expect(prefersReducedMotion()).toBe(true);
    prefs.reduced = false;
    expect(prefersReducedMotion()).toBe(false);
  });
});

describe('motion: onReducedMotionChange', () => {
  function stubChangeEvents() {
    const handlers: ((event: { matches: boolean }) => void)[] = [];
    const query = {
      matches: false,
      addEventListener: vi.fn((_type: string, handler: (event: { matches: boolean }) => void) => {
        handlers.push(handler);
      }),
      removeEventListener: vi.fn(),
    };
    const matchMedia = vi.fn(() => query);
    vi.stubGlobal('window', { matchMedia });
    return { handlers, query, matchMedia };
  }

  it('returns a harmless function when there is no window', () => {
    vi.stubGlobal('window', undefined);
    const stop = onReducedMotionChange(vi.fn());
    expect(typeof stop).toBe('function');
    expect(() => stop()).not.toThrow();
  });

  it('returns a harmless function when the window has no matchMedia', () => {
    vi.stubGlobal('window', {});
    expect(() => onReducedMotionChange(vi.fn())()).not.toThrow();
  });

  it('listens to the reduced-motion query for change events', () => {
    const { matchMedia, query } = stubChangeEvents();
    onReducedMotionChange(vi.fn());
    expect(matchMedia).toHaveBeenCalledWith('(prefers-reduced-motion: reduce)');
    expect(query.addEventListener).toHaveBeenCalledWith('change', expect.any(Function));
  });

  it('reports the new value to the listener', () => {
    const { handlers } = stubChangeEvents();
    const listener = vi.fn();
    onReducedMotionChange(listener);
    handlers[0]?.({ matches: true });
    handlers[0]?.({ matches: false });
    expect(listener.mock.calls).toEqual([[true], [false]]);
  });

  it('the returned function removes the same handler it added', () => {
    const { handlers, query } = stubChangeEvents();
    const stop = onReducedMotionChange(vi.fn());
    stop();
    expect(query.removeEventListener).toHaveBeenCalledTimes(1);
    expect(query.removeEventListener).toHaveBeenCalledWith('change', handlers[0]);
  });
});

/**
 * Takes over the clock and the frame loop. `frameAt(ms)` runs the pending animation
 * frame as if the browser painted `ms` after the animation started.
 */
function installFrameLoop(startedAt = 1000) {
  let clock = startedAt;
  let nextId = 1;
  const pending = new Map<number, (now: number) => void>();
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  const requestAnimationFrame = vi.fn((callback: (now: number) => void) => {
    const id = nextId++;
    pending.set(id, callback);
    return id;
  });
  const cancelAnimationFrame = vi.fn((id: number) => {
    pending.delete(id);
  });
  vi.stubGlobal('requestAnimationFrame', requestAnimationFrame);
  vi.stubGlobal('cancelAnimationFrame', cancelAnimationFrame);
  return {
    requestAnimationFrame,
    cancelAnimationFrame,
    pendingFrames: () => pending.size,
    frameAt(ms: number) {
      clock = startedAt + ms;
      const due = [...pending.values()];
      pending.clear();
      for (const callback of due) callback(startedAt + ms);
    },
  };
}

const fakeElement = () => ({ textContent: '' }) as unknown as HTMLElement;

describe('motion: countUp', () => {
  it('shows the starting value at once and then counts up frame by frame', () => {
    const frames = installFrameLoop();
    const el = fakeElement();
    countUp(el, 80, { duration: 1000 });
    expect(el.textContent).toBe('0');
    frames.frameAt(250); // 46.25 -> 46
    expect(el.textContent).toBe('46');
    frames.frameAt(500); // 70
    expect(el.textContent).toBe('70');
    frames.frameAt(750); // 78.75 -> 79
    expect(el.textContent).toBe('79');
  });

  it('shows the target and stops asking for frames once the duration has passed', () => {
    const frames = installFrameLoop();
    const el = fakeElement();
    countUp(el, 80, { duration: 1000 });
    frames.frameAt(500);
    expect(frames.pendingFrames()).toBe(1);
    frames.frameAt(1000);
    expect(el.textContent).toBe('80');
    expect(frames.pendingFrames()).toBe(0);
  });

  it('shows the target when the last frame arrives late', () => {
    const frames = installFrameLoop();
    const el = fakeElement();
    countUp(el, 80, { duration: 1000 });
    frames.frameAt(2500);
    expect(el.textContent).toBe('80');
    expect(frames.pendingFrames()).toBe(0);
  });

  it('keeps exactly one animation frame waiting while it counts', () => {
    const frames = installFrameLoop();
    const el = fakeElement();
    countUp(el, 80, { duration: 1000 });
    expect(frames.pendingFrames()).toBe(1);
    frames.frameAt(250);
    expect(frames.pendingFrames()).toBe(1);
    frames.frameAt(500);
    expect(frames.pendingFrames()).toBe(1);
  });

  it('counts from a given start value', () => {
    const frames = installFrameLoop();
    const el = fakeElement();
    countUp(el, 100, { from: 20, duration: 1000 });
    expect(el.textContent).toBe('20');
    frames.frameAt(500); // 20 + 80 x 0.875 = 90
    expect(el.textContent).toBe('90');
    frames.frameAt(1000);
    expect(el.textContent).toBe('100');
  });

  it('counts down when the target is below the start value', () => {
    const frames = installFrameLoop();
    const el = fakeElement();
    countUp(el, 0, { from: 80, duration: 1000 });
    expect(el.textContent).toBe('80');
    frames.frameAt(500); // 80 - 70 = 10
    expect(el.textContent).toBe('10');
    frames.frameAt(1000);
    expect(el.textContent).toBe('0');
  });

  it('formats every value it shows, including the first and the last', () => {
    const frames = installFrameLoop();
    const el = fakeElement();
    countUp(el, 0, { from: 80, duration: 1000, format: (n) => `${n} pts` });
    expect(el.textContent).toBe('80 pts');
    frames.frameAt(500);
    expect(el.textContent).toBe('10 pts');
    frames.frameAt(1000);
    expect(el.textContent).toBe('0 pts');
  });

  it('counts from 0 with no options and has finished long after it started', () => {
    const frames = installFrameLoop();
    const el = fakeElement();
    countUp(el, 50);
    expect(el.textContent).toBe('0');
    frames.frameAt(100);
    const midway = Number(el.textContent);
    expect(midway).toBeGreaterThan(0);
    expect(midway).toBeLessThan(50);
    frames.frameAt(60_000);
    expect(el.textContent).toBe('50');
  });

  it('shows 0 for a first frame that arrives before the start time', () => {
    const frames = installFrameLoop();
    const el = fakeElement();
    countUp(el, 80, { duration: 1000 });
    frames.frameAt(-16); // the browser's frame timestamp can be a little earlier than performance.now()
    expect(el.textContent).toBe('0');
  });

  describe('the stop function', () => {
    it('cancels the pending frame and jumps to the final value', () => {
      const frames = installFrameLoop();
      const el = fakeElement();
      const stop = countUp(el, 80, { duration: 1000 });
      frames.frameAt(250);
      stop();
      expect(el.textContent).toBe('80');
      expect(frames.cancelAnimationFrame).toHaveBeenCalledTimes(1);
      expect(frames.pendingFrames()).toBe(0);
    });

    it('applies the format to the final value', () => {
      installFrameLoop();
      const el = fakeElement();
      const stop = countUp(el, 80, { duration: 1000, format: (n) => `${n}!` });
      stop();
      expect(el.textContent).toBe('80!');
    });

    it('works straight away, before any frame has run', () => {
      const frames = installFrameLoop();
      const el = fakeElement();
      const stop = countUp(el, 80, { duration: 1000 });
      stop();
      expect(el.textContent).toBe('80');
      expect(frames.pendingFrames()).toBe(0);
    });

    it('is harmless to call after the animation finished', () => {
      const frames = installFrameLoop();
      const el = fakeElement();
      const stop = countUp(el, 80, { duration: 1000 });
      frames.frameAt(1000);
      expect(() => stop()).not.toThrow();
      expect(el.textContent).toBe('80');
    });
  });

  describe('when no animation is needed', () => {
    it('under reduced motion shows the final value at once and never asks for a frame', () => {
      stubReducedMotion(true);
      const frames = installFrameLoop();
      const el = fakeElement();
      countUp(el, 80, { from: 10, duration: 1000, format: (n) => `${n} pts` });
      expect(el.textContent).toBe('80 pts');
      expect(frames.requestAnimationFrame).not.toHaveBeenCalled();
    });

    it('under reduced motion the stop function is a harmless no-op', () => {
      stubReducedMotion(true);
      const frames = installFrameLoop();
      const el = fakeElement();
      const stop = countUp(el, 80);
      expect(() => stop()).not.toThrow();
      expect(el.textContent).toBe('80');
      expect(frames.cancelAnimationFrame).not.toHaveBeenCalled();
    });

    it('animates normally when reduced motion is off', () => {
      stubReducedMotion(false);
      const frames = installFrameLoop();
      const el = fakeElement();
      countUp(el, 80, { duration: 1000 });
      expect(el.textContent).toBe('0');
      expect(frames.requestAnimationFrame).toHaveBeenCalledTimes(1);
    });

    it('shows the value at once when it would not change (from equals to)', () => {
      const frames = installFrameLoop();
      const el = fakeElement();
      countUp(el, 7, { from: 7 });
      expect(el.textContent).toBe('7');
      expect(frames.requestAnimationFrame).not.toHaveBeenCalled();
    });

    it('shows 0 at once when counting from 0 to 0', () => {
      const frames = installFrameLoop();
      const el = fakeElement();
      countUp(el, 0);
      expect(el.textContent).toBe('0');
      expect(frames.requestAnimationFrame).not.toHaveBeenCalled();
    });

    cases<[number]>(
      [[0], [-1], [-900]],
      (duration) => `shows the final value at once for a duration of ${duration}`,
      (duration) => {
        const frames = installFrameLoop();
        const el = fakeElement();
        countUp(el, 50, { duration });
        expect(el.textContent).toBe('50');
        expect(frames.requestAnimationFrame).not.toHaveBeenCalled();
      },
    );

    it('formats the value shown at once', () => {
      installFrameLoop();
      const el = fakeElement();
      countUp(el, 1234, { from: 1234, format: (n) => formatPoints(n) });
      expect(el.textContent).toBe('1,234');
    });
  });
});

describe('motion: animate', () => {
  const keyframes = [{ opacity: 0 }, { opacity: 1 }];
  const options = { duration: 200, easing: 'ease-out' };

  it('returns null and does not animate under reduced motion', () => {
    stubReducedMotion(true);
    const el = { animate: vi.fn() } as unknown as Element;
    expect(animate(el, keyframes, options)).toBeNull();
    expect(el.animate).not.toHaveBeenCalled();
  });

  it('returns the Animation from element.animate otherwise', () => {
    stubReducedMotion(false);
    const running = { id: 'running animation' };
    const el = { animate: vi.fn(() => running) } as unknown as Element;
    expect(animate(el, keyframes, options)).toBe(running);
  });

  it('passes the keyframes and options through unchanged', () => {
    stubReducedMotion(false);
    const el = { animate: vi.fn(() => ({})) } as unknown as Element;
    animate(el, keyframes, options);
    expect(el.animate).toHaveBeenCalledTimes(1);
    expect(el.animate).toHaveBeenCalledWith(keyframes, options);
  });

  it('animates when there is no window to ask about reduced motion', () => {
    vi.stubGlobal('window', undefined);
    const running = {};
    const el = { animate: vi.fn(() => running) } as unknown as Element;
    expect(animate(el, keyframes, options)).toBe(running);
  });

  it('returns null where the element has no animate method', () => {
    stubReducedMotion(false);
    expect(animate({} as unknown as Element, keyframes, options)).toBeNull();
  });

  it('returns null where animate is not a function', () => {
    stubReducedMotion(false);
    expect(animate({ animate: 'nope' } as unknown as Element, keyframes, options)).toBeNull();
  });
});

describe('motion: watchVisibility', () => {
  function stubDocument() {
    const handlers: (() => void)[] = [];
    const fakeDocument = {
      hidden: false,
      addEventListener: vi.fn((_type: string, handler: () => void) => {
        handlers.push(handler);
      }),
      removeEventListener: vi.fn(),
    };
    vi.stubGlobal('document', fakeDocument);
    return { fakeDocument, handlers };
  }

  it('listens for visibilitychange', () => {
    const { fakeDocument } = stubDocument();
    watchVisibility(vi.fn(), vi.fn());
    expect(fakeDocument.addEventListener).toHaveBeenCalledWith('visibilitychange', expect.any(Function));
  });

  it('calls onHidden when the page goes to the background', () => {
    const { fakeDocument, handlers } = stubDocument();
    const onVisible = vi.fn();
    const onHidden = vi.fn();
    watchVisibility(onVisible, onHidden);
    fakeDocument.hidden = true;
    handlers[0]?.();
    expect(onHidden).toHaveBeenCalledTimes(1);
    expect(onVisible).not.toHaveBeenCalled();
  });

  it('calls onVisible when the page comes back', () => {
    const { fakeDocument, handlers } = stubDocument();
    const onVisible = vi.fn();
    const onHidden = vi.fn();
    watchVisibility(onVisible, onHidden);
    fakeDocument.hidden = true;
    handlers[0]?.();
    fakeDocument.hidden = false;
    handlers[0]?.();
    expect(onVisible).toHaveBeenCalledTimes(1);
    expect(onHidden).toHaveBeenCalledTimes(1);
  });

  it('the returned function removes the same handler', () => {
    const { fakeDocument, handlers } = stubDocument();
    const stop = watchVisibility(vi.fn(), vi.fn());
    stop();
    expect(fakeDocument.removeEventListener).toHaveBeenCalledTimes(1);
    expect(fakeDocument.removeEventListener).toHaveBeenCalledWith('visibilitychange', handlers[0]);
  });
});

// ===========================================================================
// game/format.ts
// ===========================================================================

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** The fixed "now" for every relativeTime test: noon UTC in the middle of June. */
const NOW = new Date('2026-06-15T12:00:00.000Z');
const ago = (ms: number): string => new Date(NOW.getTime() - ms).toISOString();

describe('format: relativeTime', () => {
  cases<[string, number, string]>(
    [
      ['the very same instant', 0, 'just now'],
      ['10 seconds ago', 10 * SECOND, 'just now'],
      ['44.999 seconds ago, just under the limit', 45 * SECOND - 1, 'just now'],
      ['45 seconds ago', 45 * SECOND, 'a minute ago'],
      ['one minute ago', MINUTE, 'a minute ago'],
      ['89.999 seconds ago', 90 * SECOND - 1, 'a minute ago'],
      ['two minutes ago', 2 * MINUTE, '2 minutes ago'],
      ['five minutes ago', 5 * MINUTE, '5 minutes ago'],
      ['five minutes and a few seconds ago', 5 * MINUTE + 20 * SECOND, '5 minutes ago'],
      ['thirty minutes ago', 30 * MINUTE, '30 minutes ago'],
      ['59 minutes ago', 59 * MINUTE, '59 minutes ago'],
      ['59 minutes 29 seconds ago', 59 * MINUTE + 29 * SECOND, '59 minutes ago'],
      ['exactly one hour ago', HOUR, '1 hour ago'],
      ['one hour 59 minutes ago', HOUR + 59 * MINUTE, '1 hour ago'],
      ['two hours ago', 2 * HOUR, '2 hours ago'],
      ['five hours ago', 5 * HOUR, '5 hours ago'],
      ['23 hours 59 minutes ago', 23 * HOUR + 59 * MINUTE, '23 hours ago'],
      ['exactly 24 hours ago', DAY, 'yesterday'],
      ['36 hours ago', 36 * HOUR, 'yesterday'],
      ['47 hours 59 minutes ago', 2 * DAY - MINUTE, 'yesterday'],
      ['exactly two days ago', 2 * DAY, '2 days ago'],
      ['three days ago', 3 * DAY, '3 days ago'],
      ['3 days 23 hours ago', 4 * DAY - HOUR, '3 days ago'],
      ['six days ago', 6 * DAY, '6 days ago'],
      ['6 days 23 hours 59 minutes ago', 7 * DAY - MINUTE, '6 days ago'],
    ],
    (title) => title,
    (_title, offset, expected) => {
      expect(relativeTime(ago(offset), NOW)).toBe(expected);
    },
  );

  it('90 seconds is where "a minute ago" ends and a minute count takes over', () => {
    // Whether 90 s reads "1 minute" or "2 minutes" depends on the rounding chosen; only the switch is pinned here.
    const text = relativeTime(ago(90 * SECOND), NOW);
    expect(text).not.toBe('a minute ago');
    expect(text).toMatch(/^[12] minutes? ago$/);
  });

  it('never says "60 minutes ago": just under an hour reads as 59 minutes or 1 hour', () => {
    for (const offset of [59 * MINUTE + 30 * SECOND, 59 * MINUTE + 45 * SECOND, HOUR - 1]) {
      expect(relativeTime(ago(offset), NOW)).toMatch(/^(59 minutes|1 hour) ago$/);
    }
  });

  it('uses the singular for exactly one hour and the plural from two', () => {
    expect(relativeTime(ago(HOUR), NOW)).toBe('1 hour ago');
    expect(relativeTime(ago(2 * HOUR), NOW)).toBe('2 hours ago');
  });

  // The date text follows the runtime's default locale, so these checks look at the year only and assume a
  // Gregorian-calendar locale with Western digits (true for CI and en-* machines).
  describe('a week or more ago gives a date, not a relative phrase', () => {
    it('exactly seven days ago is already a date', () => {
      const text = relativeTime(ago(7 * DAY), NOW);
      expect(text).not.toMatch(/ago|yesterday|just now/);
      expect(text).toMatch(/\p{N}/u);
    });

    it('a month ago in the same year shows a date without the year', () => {
      const text = relativeTime(ago(30 * DAY), NOW); // mid-May 2026
      expect(text).not.toMatch(/ago|yesterday|just now/);
      expect(text).toMatch(/\p{N}/u);
      expect(text).not.toContain('2026');
    });

    it('an earlier month of the same year also has no year', () => {
      const text = relativeTime('2026-01-20T12:00:00.000Z', NOW);
      expect(text).toMatch(/\p{N}/u);
      expect(text).not.toContain('2026');
    });

    it('a date in a previous year includes the year', () => {
      const text = relativeTime('2025-06-20T12:00:00.000Z', NOW);
      expect(text).not.toMatch(/ago|yesterday|just now/);
      expect(text).toContain('2025');
    });

    it('a date a few days before New Year but in the previous year includes the year', () => {
      const text = relativeTime('2025-12-28T12:00:00.000Z', NOW);
      expect(text).toContain('2025');
    });

    it('a date several years back includes that year', () => {
      expect(relativeTime('2019-03-10T12:00:00.000Z', NOW)).toContain('2019');
    });

    it('asks for a short month and day in the same year, and a medium date style otherwise', () => {
      const spy = vi.spyOn(Date.prototype, 'toLocaleDateString').mockReturnValue('formatted date');
      expect(relativeTime(ago(30 * DAY), NOW)).toBe('formatted date');
      expect(spy).toHaveBeenLastCalledWith(undefined, { month: 'short', day: 'numeric' });
      expect(relativeTime('2025-06-20T12:00:00.000Z', NOW)).toBe('formatted date');
      expect(spy).toHaveBeenLastCalledWith(undefined, { dateStyle: 'medium' });
    });
  });

  describe('times in the future', () => {
    cases<[string, number]>(
      [
        ['a second ahead', SECOND],
        ['ten minutes ahead (a clock a little fast)', 10 * MINUTE],
        ['an hour ahead', HOUR],
        ['a day ahead', DAY],
        ['a year ahead', 365 * DAY],
      ],
      (title) => `${title} reads as just now`,
      (_title, ahead) => {
        expect(relativeTime(new Date(NOW.getTime() + ahead).toISOString(), NOW)).toBe('just now');
      },
    );
  });

  describe('invalid input is handed back unchanged', () => {
    cases<[string]>(
      [['not a date'], [''], ['yesterday'], ['2026-13-45T99:00:00Z'], ['null'], ['undefined'], ['12/34/5678']],
      (iso) => `returns ${show(iso)} as it was`,
      (iso) => {
        expect(relativeTime(iso, NOW)).toBe(iso);
      },
    );
  });

  describe('other ways of writing a valid time', () => {
    it('understands a time zone offset', () => {
      // 13:00 at +02:00 is 11:00 UTC, one hour before NOW.
      expect(relativeTime('2026-06-15T13:00:00+02:00', NOW)).toBe('1 hour ago');
    });

    it('understands a date without a time (midnight UTC)', () => {
      // 2026-06-14T00:00Z is 36 hours before noon on the 15th.
      expect(relativeTime('2026-06-14', NOW)).toBe('yesterday');
    });

    it('understands fractional seconds', () => {
      // 11:54:59.750 is 5 minutes and 0.25 seconds before noon, so "5 minutes" whichever way minutes are rounded.
      expect(relativeTime('2026-06-15T11:54:59.750Z', NOW)).toBe('5 minutes ago');
    });
  });

  it('uses the current time when no "now" is given', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    expect(relativeTime(ago(5 * MINUTE))).toBe('5 minutes ago');
    expect(relativeTime(ago(3 * DAY))).toBe('3 days ago');
    expect(relativeTime(NOW.toISOString())).toBe('just now');
  });

  it('does not change the "now" it is given', () => {
    const now = new Date(NOW);
    relativeTime(ago(3 * DAY), now);
    expect(now.getTime()).toBe(NOW.getTime());
  });
});

describe('format: formatPoints', () => {
  cases<[number, string]>(
    [
      [0, '0'],
      [5, '5'],
      [10, '10'],
      [160, '160'],
      [999, '999'],
      [1000, '1,000'],
      [1234, '1,234'],
      [12_345, '12,345'],
      [123_456, '123,456'],
      [1_234_567, '1,234,567'],
    ],
    (points, expected) => `${points} -> ${show(expected)}`,
    (points, expected) => {
      expect(formatPoints(points)).toBe(expected);
    },
  );
});

describe('format: signedPoints', () => {
  cases<[number, string]>(
    [
      [5, '+5'],
      [10, '+10'],
      [100, '+100'],
      [160, '+160'],
      [999, '+999'],
      [1000, '+1,000'],
      [1234, '+1,234'],
      [1_234_567, '+1,234,567'],
    ],
    (points, expected) => `${points} -> ${show(expected)}`,
    (points, expected) => {
      expect(signedPoints(points)).toBe(expected);
    },
  );

  // The minus is U+2212 (a proper minus sign), not the hyphen-minus on the keyboard.
  cases<[number, string]>(
    [
      [-5, '−5'],
      [-10, '−10'],
      [-100, '−100'],
      [-1000, '−1,000'],
      [-1234, '−1,234'],
      [-1_234_567, '−1,234,567'],
    ],
    (points, expected) => `${points} -> ${show(expected)}`,
    (points, expected) => {
      expect(signedPoints(points)).toBe(expected);
    },
  );

  it('uses a proper minus sign (U+2212), never a hyphen-minus, for negatives', () => {
    const text = signedPoints(-5);
    expect(text.charCodeAt(0)).toBe(0x2212);
    expect(text).not.toContain('-');
  });

  it('uses a plus sign for positives and never a minus', () => {
    const text = signedPoints(5);
    expect(text.startsWith('+')).toBe(true);
    expect(text).not.toContain('−');
    expect(text).not.toContain('-');
  });

  it('does not show a minus sign for zero', () => {
    const text = signedPoints(0);
    expect(text).not.toContain('−');
    expect(text).not.toContain('-');
    expect(text).toContain('0');
  });
});

describe('format: winRateText', () => {
  it('shows an en dash when no games have been played (null)', () => {
    expect(winRateText({ winPercentage: null })).toBe('–');
  });

  it('the placeholder is an en dash, not a hyphen or an em dash', () => {
    const text = winRateText({ winPercentage: null });
    expect(text).not.toBe('-');
    expect(text).not.toBe('—');
  });

  cases<[number, string]>(
    [
      [0, '0%'],
      [100, '100%'],
      [50, '50%'],
      [25, '25%'],
      [75, '75%'],
      [50.0, '50%'],
      [1, '1%'],
    ],
    (rate, expected) => `the whole number ${rate} is shown without decimals: ${show(expected)}`,
    (rate, expected) => {
      expect(winRateText({ winPercentage: rate })).toBe(expected);
    },
  );

  cases<[number, string]>(
    [
      [66.7, '66.7%'],
      [33.3, '33.3%'],
      [12.5, '12.5%'],
      [0.5, '0.5%'],
      [99.9, '99.9%'],
      [87.5, '87.5%'],
      [14.3, '14.3%'],
    ],
    (rate, expected) => `the fraction ${rate} is shown with one decimal: ${show(expected)}`,
    (rate, expected) => {
      expect(winRateText({ winPercentage: rate })).toBe(expected);
    },
  );

  it('rounds an unrounded rate to one decimal place (2 wins in 3 games = 66.666...)', () => {
    expect(winRateText({ winPercentage: 200 / 3 })).toBe('66.7%');
  });
});

describe('format: attemptsText', () => {
  cases<[number, number, string]>(
    [
      [0, 5, '0 of 5 tries'],
      [1, 5, '1 of 5 tries'], // the plural follows the maximum, not the number used
      [2, 5, '2 of 5 tries'],
      [3, 5, '3 of 5 tries'],
      [5, 5, '5 of 5 tries'],
      [0, 1, '0 of 1 try'],
      [1, 1, '1 of 1 try'],
      [2, 3, '2 of 3 tries'],
    ],
    (used, max, expected) => `${used} of ${max} -> ${show(expected)}`,
    (used, max, expected) => {
      expect(attemptsText(used, max)).toBe(expected);
    },
  );
});

describe('format: hintsText', () => {
  cases<[number, string]>(
    [
      [0, 'No hints'],
      [1, '1 hint'],
      [2, '2 hints'],
      [3, '3 hints'],
    ],
    (used, expected) => `${used} -> ${show(expected)}`,
    (used, expected) => {
      expect(hintsText(used)).toBe(expected);
    },
  );
});

describe('format: streakText', () => {
  cases<[number, string]>(
    [
      [0, 'No streak yet'],
      [-1, 'No streak yet'],
      [1, '1 win'],
      [2, '2 wins in a row'],
      [3, '3 wins in a row'],
      [10, '10 wins in a row'],
    ],
    (streak, expected) => `${streak} -> ${show(expected)}`,
    (streak, expected) => {
      expect(streakText(streak)).toBe(expected);
    },
  );
});
