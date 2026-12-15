// What the browser remembers about the player between visits: the last name
// and avatar (so the welcome form can be pre-filled) and each name's avatar.
// None of this is sent to the server; the avatar is purely a client choice.

import { usernameKey } from '../../shared/username.js';
import { type KeyValueStore, readJson, writeJson } from './storage.js';

export const AVATAR_IDS = ['fox', 'owl', 'cat', 'bear', 'robot', 'alien', 'astronaut', 'dino'] as const;
export type AvatarId = (typeof AVATAR_IDS)[number] | 'default';

export const AVATAR_LABELS: Record<AvatarId, string> = {
  default: 'Starter',
  fox: 'Fox',
  owl: 'Owl',
  cat: 'Cat',
  bear: 'Bear',
  robot: 'Robot',
  alien: 'Alien',
  astronaut: 'Astro',
  dino: 'Dino',
};

export const KEY_LAST_PLAYER = 'numberQuest.lastPlayer';
export const KEY_AVATARS = 'numberQuest.avatars';
export const KEY_AVATAR_ORDER = 'numberQuest.avatarOrder';

export function isAvatarId(value: unknown): value is AvatarId {
  return value === 'default' || (typeof value === 'string' && (AVATAR_IDS as readonly string[]).includes(value));
}

export interface LastPlayer {
  readonly name: string;
  readonly avatar: AvatarId;
}

export function loadLastPlayer(store: KeyValueStore): LastPlayer | null {
  const value = readJson(store, KEY_LAST_PLAYER);
  if (typeof value !== 'object' || value === null) return null;
  const { name, avatar } = value as Record<string, unknown>;
  if (typeof name !== 'string' || name.trim() === '') return null;
  return { name, avatar: isAvatarId(avatar) ? avatar : 'default' };
}

/** The avatar this browser last used with `name` (matched without regard to case), if any. */
export function avatarForName(store: KeyValueStore, name: string): AvatarId | null {
  const map = readJson(store, KEY_AVATARS);
  if (typeof map !== 'object' || map === null) return null;
  const value = (map as Record<string, unknown>)[usernameKey(name)];
  return isAvatarId(value) ? value : null;
}

const MAX_REMEMBERED = 20;

/**
 * Remembers which avatar `name` used. Only the 20 most recently used names are kept: this is a
 * convenience, not a database. The order of use has its own list, because JavaScript lists object
 * keys that look like numbers (a player called "2024") before all the others, whatever order
 * they were added in.
 */
export function rememberPlayer(store: KeyValueStore, name: string, avatar: AvatarId): void {
  writeJson(store, KEY_LAST_PLAYER, { name, avatar });
  const existing = readJson(store, KEY_AVATARS);
  const map: Record<string, unknown> = typeof existing === 'object' && existing !== null && !Array.isArray(existing) ? { ...(existing as Record<string, unknown>) } : {};

  const listed = readJson(store, KEY_AVATAR_ORDER);
  const order = (Array.isArray(listed) ? listed : []).filter((key): key is string => typeof key === 'string' && Object.hasOwn(map, key));
  for (const key of Object.keys(map)) if (!order.includes(key)) order.unshift(key); // unlisted ones count as the oldest

  const key = usernameKey(name);
  const next = [...order.filter((other) => other !== key), key];
  map[key] = avatar;
  while (next.length > MAX_REMEMBERED) delete map[next.shift() as string];

  writeJson(store, KEY_AVATARS, map);
  writeJson(store, KEY_AVATAR_ORDER, next);
}
