// Session storage. The file repository keeps the whole session map in one JSON
// file and rewrites it atomically (write to a temp file, then rename) after
// every accepted or rejected action, so a process restart resumes exactly
// where play stopped. This is sized for a classroom game, not for heavy traffic.

import { mkdirSync, readFileSync, renameSync, writeFileSync, existsSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Round } from '../shared/models.js';

export interface StoredSession {
  readonly id: string;
  readonly createdAt: string;
  /** Number of telemetry events emitted for this run so far. */
  readonly sequence: number;
  readonly round: Round;
  /** Set when the session was replaced through restart. */
  readonly replacedBy?: string;
  /** The player this round belongs to (see history.ts). */
  readonly playerId?: string;
}

export interface SessionRepository {
  get(id: string): StoredSession | undefined;
  save(session: StoredSession): void;
}

export class MemoryRepository implements SessionRepository {
  protected readonly sessions = new Map<string, StoredSession>();

  get(id: string): StoredSession | undefined {
    return this.sessions.get(id);
  }

  save(session: StoredSession): void {
    this.sessions.set(session.id, session);
  }
}

interface FileShape {
  readonly version: 1;
  readonly sessions: StoredSession[];
}

export class FileRepository extends MemoryRepository {
  constructor(private readonly filePath: string) {
    super();
    this.load();
  }

  override save(session: StoredSession): void {
    super.save(session);
    this.flush();
  }

  private load(): void {
    if (!existsSync(this.filePath)) return;
    const parsed = JSON.parse(readFileSync(this.filePath, 'utf8')) as FileShape;
    if (parsed.version !== 1 || !Array.isArray(parsed.sessions)) {
      throw new Error(`Unrecognised session file format in ${this.filePath}`);
    }
    for (const session of parsed.sessions) this.sessions.set(session.id, session);
  }

  private flush(): void {
    mkdirSync(dirname(this.filePath), { recursive: true });
    const data: FileShape = { version: 1, sessions: [...this.sessions.values()] };
    const temp = `${this.filePath}.${process.pid}.tmp`;
    writeFileSync(temp, JSON.stringify(data), 'utf8');
    renameSync(temp, this.filePath);
  }
}
