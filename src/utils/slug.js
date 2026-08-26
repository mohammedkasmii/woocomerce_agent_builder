const SLUG_RE = /^[a-z0-9-]+$/;

export function assertSlug(value, label = 'value') {
  if (!SLUG_RE.test(value)) {
    throw new Error(`Invalid ${label}: "${value}" — must match /^[a-z0-9-]+$/`);
  }
  return value;
}
