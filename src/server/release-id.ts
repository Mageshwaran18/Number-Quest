// The release identity (docs/observability.md, section 3): NQ_RELEASE_ID names the build that is running,
// and /healthz repeats it, so that a response can say which build produced it.

const RELEASE_ID_PATTERN = /^[A-Za-z0-9._:+-]{1,80}$/;

/** Undefined when no identity is set; an invalid value stops the start-up instead of being guessed at. */
export function parseReleaseId(value: string | undefined): string | undefined {
  if (value === undefined || value === '') return undefined;
  if (!RELEASE_ID_PATTERN.test(value)) {
    throw new Error('NQ_RELEASE_ID must be 1 to 80 characters from A-Z a-z 0-9 . _ : + -');
  }
  return value;
}
