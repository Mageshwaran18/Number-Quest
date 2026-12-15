// The request ID rule, shared by the server and the page (see docs/observability.md, section 1).
// An ID is 1 to 64 characters from A-Z a-z 0-9 . _ - so it is safe in a header, in a log line and on screen.

export const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;

export function isValidRequestId(value: unknown): value is string {
  return typeof value === 'string' && REQUEST_ID_PATTERN.test(value);
}
