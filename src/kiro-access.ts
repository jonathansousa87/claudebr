/**
 * Access vocabulary owned by the Kiro adapter, not by ACP. Each value maps to
 * a policy in the adapter; `repo-write` is enabled only for the explicit
 * implementation flow or the direct Kiro brain in Chat. Manual mode asks the
 * user; automatic mode can continue only after the adapter's allowlist check.
 */
export const KIRO_ACCESS = ['opinion', 'repo-read', 'repo-write'] as const

export type KiroAccess = (typeof KIRO_ACCESS)[number]

/** Access values exposed to participant seats; implementation uses repo-write separately. */
export type EnabledKiroAccess = Exclude<KiroAccess, 'repo-write'>
