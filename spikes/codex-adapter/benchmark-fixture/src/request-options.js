const DEFAULT_OPTIONS = Object.freeze({
  timeoutMs: 5_000,
  retries: 2,
  headers: Object.freeze({
    accept: 'application/json',
    'x-client': 'fixture-v1',
  }),
})

export function buildRequestOptions(overrides = {}) {
  return { ...DEFAULT_OPTIONS, ...overrides }
}
