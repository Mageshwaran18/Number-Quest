// HTTP boundary built on node:http. Validates every request, maps game
// decisions to status codes, and serves the static browser files.

import { readFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import type { ApiEnvelope, ApiErrorCode, RejectionCode } from '../shared/models.js';
import { DatabaseError } from './database.js';
import { type HistoryStore, InvalidUsernameError } from './history.js';
import { type ActionResult, type GameService, PlayerError } from './session.js';
import { DEFAULT_SUGGESTION_TIMEOUT_MS, getSuggestion, localSuggestionService, type SuggestionService } from './suggestion.js';
import { resolveRequestId } from './request-id.js';
import type { MemoryCollector } from './telemetry.js';

export interface AppOptions {
  readonly service: GameService;
  readonly events?: MemoryCollector;
  /** Players and game history. Without it the /api/players routes answer 404. */
  readonly history?: HistoryStore;
  /** Gives ideas for the next guess. Defaults to the built-in local service. */
  readonly suggestionService?: SuggestionService;
  /** How long to wait for a suggestion before using the fallback. */
  readonly suggestionTimeoutMs?: number;
  /** Directory containing index.html and styles.css. */
  readonly publicDir: string;
  /** Compiled output directory; only its client/ and shared/ folders are served. */
  readonly distDir: string;
  readonly log?: (line: string) => void;
  /** The build that is running (NQ_RELEASE_ID). /healthz repeats it. */
  readonly releaseId?: string;
}

const MAX_BODY_BYTES = 1024;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'",
};

/** Validation failures are malformed input (400); state conflicts are 409. */
function statusForRejection(code: RejectionCode): number {
  switch (code) {
    case 'EMPTY_GUESS':
    case 'NOT_A_NUMBER':
    case 'NOT_INTEGER':
    case 'OUT_OF_RANGE':
    case 'UNKNOWN_HINT':
      return 400;
    case 'DUPLICATE_GUESS':
    case 'HINT_ALREADY_USED':
    case 'GAME_OVER':
      return 409;
  }
}

/** What one request knows about itself while it is handled: its ID, and what its log line should add. */
interface RequestContext {
  readonly requestId: string;
  /** The error or rejection code of the answer, if it has one. */
  code?: string;
  /** For the suggestion route: which service answered, or why the fallback was used. */
  hint?: string;
}

const contexts = new WeakMap<ServerResponse, RequestContext>();

/** An answer with "accepted" and "message" is an envelope (game actions and every error). */
function isEnvelope(body: unknown): body is Record<string, unknown> {
  return typeof body === 'object' && body !== null && 'accepted' in body && 'message' in body;
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: ApiErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export function createApp(options: AppOptions) {
  const { service, events, history, log = () => {} } = options;
  const suggestionService = options.suggestionService ?? localSuggestionService;
  const suggestionTimeoutMs = options.suggestionTimeoutMs ?? DEFAULT_SUGGESTION_TIMEOUT_MS;
  const publicDir = resolve(options.publicDir);
  const distDir = resolve(options.distDir);

  return async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const started = Date.now();
    const requestId = resolveRequestId(req.headers['x-request-id']);
    const context: RequestContext = { requestId };
    contexts.set(res, context);
    res.setHeader('X-Request-Id', requestId); // before anything else is written, so every answer has it
    const method = req.method ?? 'GET';
    // For the log line only, until the address has been read: it is quoted, so odd characters cannot fake a line.
    let path = JSON.stringify((req.url ?? '/').slice(0, 80));

    try {
      const url = parseTarget(req.url);
      path = url.pathname;
      await route(method, path, req, res, url, requestId);
    } catch (error) {
      if (error instanceof HttpError) {
        sendJson(res, error.status, envelope(false, null, null, error.message, error.code));
      } else if (error instanceof PlayerError) {
        const status = error.code === 'PLAYER_NOT_FOUND' ? 404 : 400;
        sendJson(res, status, envelope(false, null, null, error.message, error.code));
      } else if (error instanceof InvalidUsernameError) {
        sendJson(res, 400, envelope(false, null, null, error.message, 'INVALID_USERNAME'));
      } else if (error instanceof DatabaseError) {
        // Log the driver's reason for the operator; send the player a plain message.
        const cause = error.cause instanceof Error ? ` (${error.cause.message})` : '';
        log(`[database] ${method} ${path}: ${error.message}${cause} requestId=${requestId}`);
        sendJson(
          res,
          503,
          envelope(
            false,
            null,
            null,
            'Game history could not be saved or loaded right now. Nothing was lost; please try again.',
            'DATABASE_UNAVAILABLE',
          ),
        );
      } else {
        log(`[error] ${method} ${path}: ${error instanceof Error ? error.message : String(error)} requestId=${requestId}`);
        if (!res.headersSent) {
          sendJson(res, 500, envelope(false, null, null, 'Something went wrong on the server.', 'INTERNAL_ERROR'));
        }
      }
    } finally {
      const code = context.code ? ` code=${context.code}` : '';
      const hint = context.hint ? ` hint=${context.hint}` : '';
      log(`${method} ${path} ${res.statusCode} ${Date.now() - started}ms requestId=${requestId}${code}${hint}`);
    }
  };

  async function route(method: string, path: string, req: IncomingMessage, res: ServerResponse, url: URL, requestId: string) {
    if (path === '/healthz') {
      requireMethod(method, 'GET');
      return sendJson(res, 200, options.releaseId ? { status: 'ok', release: options.releaseId } : { status: 'ok' });
    }

    if (path === '/api/game-config') {
      requireMethod(method, 'GET');
      return sendJson(res, 200, service.config);
    }

    if (path === '/api/games') {
      requireMethod(method, 'POST');
      // The body is optional so plain `POST /api/games` still parses; the
      // service decides whether a player is required.
      const body = req.headers['content-type'] ? await readJsonBody(req) : {};
      const playerId = body.playerId;
      if (playerId !== undefined && (typeof playerId !== 'string' || !UUID_PATTERN.test(playerId))) {
        throw new HttpError(400, 'MALFORMED_REQUEST', 'playerId must be a player ID string.');
      }
      const result = service.start(playerId as string | undefined, requestId);
      return sendResult(res, result, 201);
    }

    if (path === '/api/players' || path.startsWith('/api/players/')) {
      return routePlayers(method, path, req, res, url);
    }

    const match = /^\/api\/games\/([^/]+)(?:\/(guesses|hints|restart|events|suggestion))?$/.exec(path);
    if (match) {
      const id = match[1] ?? '';
      const sub = match[2];
      if (!UUID_PATTERN.test(id)) {
        throw new HttpError(400, 'MALFORMED_REQUEST', 'Session ID is not valid.');
      }

      if (!sub) {
        requireMethod(method, 'GET');
        const view = service.view(id);
        if (!view) throw notFound();
        return sendJson(res, 200, envelope(true, id, view, ''));
      }

      if (sub === 'events') {
        requireMethod(method, 'GET');
        if (!service.view(id)) throw notFound();
        return sendJson(res, 200, { runId: id, events: events?.list(id) ?? [] });
      }

      if (sub === 'suggestion') {
        // Only reads the game. It never uses an attempt, saves anything or adds an event.
        requireMethod(method, 'GET');
        const view = service.view(id);
        if (!view) throw notFound();
        const suggestion = await getSuggestion(view, suggestionService, suggestionTimeoutMs);
        const context = contexts.get(res);
        if (context && suggestion) context.hint = suggestion.reason ? `${suggestion.source}:${suggestion.reason}` : suggestion.source;
        if (!suggestion) {
          return sendJson(
            res,
            409,
            envelope(false, id, view, 'This round is over, so there is nothing to suggest.', 'GAME_OVER'),
          );
        }
        return sendJson(res, 200, { ...envelope(true, id, view, ''), suggestion });
      }

      requireMethod(method, 'POST');

      if (sub === 'restart') {
        const result = service.restart(id, requestId);
        if (!result) throw notFound();
        return sendResult(res, result, 201);
      }

      const body = await readJsonBody(req);
      if (sub === 'guesses') {
        if (!('guess' in body)) {
          throw new HttpError(400, 'MALFORMED_REQUEST', 'Request body must include "guess".');
        }
        const result = service.guess(id, body.guess, requestId);
        if (!result) throw notFound();
        return sendResult(res, result);
      }

      if (!('type' in body)) {
        throw new HttpError(400, 'MALFORMED_REQUEST', 'Request body must include "type".');
      }
      const result = service.hint(id, body.type, requestId);
      if (!result) throw notFound();
      return sendResult(res, result);
    }

    if (path.startsWith('/api/')) {
      throw new HttpError(404, 'NOT_FOUND', 'No such API endpoint.');
    }

    requireMethod(method, 'GET', 'HEAD');
    return serveStatic(path, res);
  }

  async function routePlayers(method: string, path: string, req: IncomingMessage, res: ServerResponse, url: URL) {
    if (!history) throw new HttpError(404, 'NOT_FOUND', 'No such API endpoint.');

    if (path === '/api/players') {
      // GET ?username=… looks a player up without creating one ("View my history").
      if (method === 'GET') {
        const player = history.findPlayerByUsername(url.searchParams.get('username') ?? '');
        if (!player) throw new HttpError(404, 'PLAYER_NOT_FOUND', 'No games have been played under that name yet.');
        return sendJson(res, 200, { player });
      }
      // POST { username } finds or creates the player before a game starts.
      requireMethod(method, 'POST');
      const body = await readJsonBody(req);
      if (!('username' in body)) throw new HttpError(400, 'MALFORMED_REQUEST', 'Request body must include "username".');
      const { player, created } = history.findOrCreatePlayer(body.username);
      return sendJson(res, created ? 201 : 200, { player, returning: !created });
    }

    const match = /^\/api\/players\/([^/]+)(\/history)?$/.exec(path);
    if (!match) throw new HttpError(404, 'NOT_FOUND', 'No such API endpoint.');
    const id = match[1] ?? '';
    if (!UUID_PATTERN.test(id)) throw new HttpError(400, 'MALFORMED_REQUEST', 'Player ID is not valid.');
    requireMethod(method, 'GET');

    if (match[2]) {
      const result = history.getHistory(id);
      if (!result) throw new HttpError(404, 'PLAYER_NOT_FOUND', 'That player could not be found.');
      return sendJson(res, 200, result);
    }
    const player = history.getPlayer(id);
    if (!player) throw new HttpError(404, 'PLAYER_NOT_FOUND', 'That player could not be found.');
    return sendJson(res, 200, { player });
  }

  async function serveStatic(path: string, res: ServerResponse) {
    let file: string | undefined;
    if (path === '/' || path === '/index.html') file = resolve(publicDir, 'index.html');
    else if (path === '/styles.css') file = resolve(publicDir, 'styles.css');
    else if (path.startsWith('/js/client/') || path.startsWith('/js/shared/')) {
      try {
        file = resolve(distDir, `.${decodeURIComponent(path.slice('/js'.length))}`);
      } catch {
        file = undefined; // malformed percent-encoding
      }
      // Path traversal guard: the resolved file must stay inside dist/client or dist/shared.
      const allowed = [resolve(distDir, 'client') + sep, resolve(distDir, 'shared') + sep];
      if (file && !allowed.some((dir) => file!.startsWith(dir))) file = undefined;
    }

    const type = file ? CONTENT_TYPES[extname(file)] : undefined;
    if (!file || !type) return sendText(res, 404, 'Not found');

    try {
      const content = await readFile(file);
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache', ...SECURITY_HEADERS });
      res.end(content);
    } catch {
      sendText(res, 404, 'Not found');
    }
  }
}

function sendResult(res: ServerResponse, result: ActionResult, successStatus = 200) {
  const status = result.accepted ? successStatus : statusForRejection(result.code!);
  sendJson(
    res,
    status,
    envelope(result.accepted, result.sessionId, result.view, result.message, result.code ?? undefined),
  );
}

function envelope(
  accepted: boolean,
  sessionId: string | null,
  state: ApiEnvelope['state'],
  message: string,
  code?: ApiErrorCode,
): ApiEnvelope {
  return code ? { accepted, sessionId, state, message, code } : { accepted, sessionId, state, message };
}

function notFound() {
  return new HttpError(404, 'SESSION_NOT_FOUND', 'That game session does not exist. Start a new game.');
}

/**
 * Reads the request target. Node's HTTP parser passes some odd targets on unchanged (`//`, `//[`, `/\`), and
 * the URL parser refuses them, so they are answered with a 400 instead of ending up as an unhandled error.
 */
function parseTarget(target: string | undefined): URL {
  try {
    return new URL(target ?? '/', 'http://localhost');
  } catch {
    throw new HttpError(400, 'MALFORMED_REQUEST', 'The web address of that request is not valid.');
  }
}

function requireMethod(method: string, ...allowed: string[]) {
  if (!allowed.includes(method)) {
    throw new HttpError(405, 'MALFORMED_REQUEST', `Method ${method} is not allowed here.`);
  }
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const type = req.headers['content-type'] ?? '';
  if (!type.toLowerCase().startsWith('application/json')) {
    throw new HttpError(400, 'MALFORMED_REQUEST', 'Content-Type must be application/json.');
  }

  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY_BYTES) throw new HttpError(400, 'MALFORMED_REQUEST', 'Request body is too large.');
    chunks.push(chunk as Buffer);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'MALFORMED_REQUEST', 'Request body is not valid JSON.');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new HttpError(400, 'MALFORMED_REQUEST', 'Request body must be a JSON object.');
  }
  return parsed as Record<string, unknown>;
}

function sendJson(res: ServerResponse, status: number, body: unknown) {
  const context = contexts.get(res);
  if (context && isEnvelope(body)) {
    if (typeof body.code === 'string') context.code = body.code;
    body = { ...body, requestId: context.requestId };
  }
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...SECURITY_HEADERS,
  });
  res.end(JSON.stringify(body));
}

function sendText(res: ServerResponse, status: number, text: string) {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', ...SECURITY_HEADERS });
  res.end(text);
}
