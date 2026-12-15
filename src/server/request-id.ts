// Gives every HTTP request its ID (docs/observability.md, section 1). A caller may choose the ID by sending a
// valid X-Request-Id header, so that it can search for it afterwards; anything else gets a new random UUID.

import { randomUUID } from 'node:crypto';
import { isValidRequestId } from '../shared/request-id.js';

/** A valid incoming ID is reused. A missing or invalid one (or a repeated header) is replaced, never echoed. */
export function resolveRequestId(incoming: string | readonly string[] | undefined): string {
  return typeof incoming === 'string' && isValidRequestId(incoming) ? incoming : randomUUID();
}
