
export type CacheMetricsReliability =
  | 'reliable'
  | 'advisory'
  | 'unsupported'

/** Unified cache metrics for one API response. */
export type CacheMetrics = {
  /** Tokens served from cache on this request. */
  read: number
  /**
   * Tokens written INTO the cache on this request. Only non-zero for
   * providers with explicit caching (Anthropic family).
   */
  created: number
  /**
   * Total input tokens the request is measured against, computed uniformly
   * as `fresh + read + created` after the shim normalizes every provider
   * to the Anthropic convention. Used as the denominator for hit-rate.
   */
  total: number
  /**
   * `read / total`, or null when the denominator is zero or the provider
   * doesn't support cache reporting.
   */
  hitRate: number | null
  /**
   * False for providers that do not expose cache data at all. Callers
   * should render "N/A" instead of "0%" in that case.
   */
  supported: boolean
}

/** Empty reference returned for unsupported providers — copy elision. */
const UNSUPPORTED: CacheMetrics = {
  read: 0,
  created: 0,
  total: 0,
  hitRate: null,
  supported: false,
}

/** Raw usage shape — intentionally permissive, each provider picks its fields. */
export type RawUsage = Record<string, unknown> | null | undefined

function asNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

function pickPath(usage: RawUsage, path: string[]): unknown {
  let cur: unknown = usage
  for (const key of path) {
    if (cur == null || typeof cur !== 'object') return undefined
    cur = (cur as Record<string, unknown>)[key]
  }
  return cur
}

/**
 * Read the cached-tokens count from a RAW provider usage object, handling
 * every shape we know about. Callers are the shim layer (openaiShim,
 * codexShim) — the only place where the native provider fields still
 * exist before conversion to Anthropic shape.
 *
 * Order of fallbacks is deliberate: the first non-zero match wins, so
 * adding a provider that combines shapes is safe as long as we list the
 * most authoritative field first.
 */
export function extractCacheReadFromRawUsage(usage: RawUsage): number {
  if (!usage || typeof usage !== 'object') return 0
  const u = usage as Record<string, unknown>
  // 1. Anthropic-native shape — already normalized upstream.
  const anthropicRead = asNumber(u.cache_read_input_tokens)
  if (anthropicRead > 0) return anthropicRead
  // 2. OpenAI / Codex — cached_tokens nested under input/prompt details.
  //    Responses API uses `input_tokens_details`, Chat Completions uses
  //    `prompt_tokens_details`; some models report both with the same value.
  const openaiNested =
    asNumber(pickPath(usage, ['input_tokens_details', 'cached_tokens'])) ||
    asNumber(pickPath(usage, ['prompt_tokens_details', 'cached_tokens']))
  if (openaiNested > 0) return openaiNested
  // 3. Kimi / Moonshot — top-level cached_tokens (not nested).
  const kimi = asNumber(u.cached_tokens)
  if (kimi > 0) return kimi
  // 4. DeepSeek — hit/miss split at top level.
  const deepseek = asNumber(u.prompt_cache_hit_tokens)
  if (deepseek > 0) return deepseek
  // 5. Gemini — cached_content_token_count.
  const gemini = asNumber(u.cached_content_token_count)
  if (gemini > 0) return gemini
  return 0
}

/**
 * Shape produced by the shim layer — matches the Anthropic BetaUsage
 * fields that every downstream caller (cost-tracker, REPL, /cache-stats)
 * consumes. Keeping it in this module lets the shim and the integration
 * tests share one definition and eliminates the drift class of bugs
 * where a shim is updated but a test simulator isn't.
 */
export type NormalizedShimUsage = {
  input_tokens: number
  output_tokens: number
  cache_creation_input_tokens: number
  cache_read_input_tokens: number
}

/**
 * Convert raw provider usage (any known shape) into the Anthropic-shape
 * `NormalizedShimUsage` used throughout the codebase. Single source of
 * truth for the shim layer — `codexShim.makeUsage`,
 * `openaiShim.convertChunkUsage`, and the non-streaming response in
 * `OpenAIShimMessages` all call this helper, and the integration test
 * calls it directly instead of re-implementing the conversion.
 *
 * Design contract:
 *   - `cache_read_input_tokens` comes from `extractCacheReadFromRawUsage`
 *     (provider-aware extraction).
 *   - `input_tokens` is rewritten to Anthropic convention: FRESH only,
 *     with `cache_read` subtracted from the raw prompt count if the
 *     provider included it there (OpenAI family does; Anthropic native
 *     already excludes it).
 *   - `cache_creation_input_tokens` is always 0 at the shim boundary —
 *     only Anthropic native emits a non-zero creation count, and it
 *     doesn't flow through these shims.
 *   - Output token count accepts both `output_tokens` (Codex/Responses)
 *     and `completion_tokens` (Chat Completions).
 *
 * Observed raw shapes per provider (pinned so future drift is caught):
 *   - OpenAI Chat Completions:
 *       `{ prompt_tokens, completion_tokens,
 *          prompt_tokens_details: { cached_tokens } }`
 *       where `cached_tokens` is a SUBSET of `prompt_tokens` — hence
 *       the subtraction below.
 *   - OpenAI Codex / Responses API:
 *       `{ input_tokens, output_tokens,
 *          input_tokens_details: { cached_tokens } }`
 *       same convention: cached is included in `input_tokens`.
 *   - Anthropic native:
 *       `{ input_tokens, output_tokens,
 *          cache_read_input_tokens, cache_creation_input_tokens }`
 *       cached is EXCLUDED from `input_tokens`. The subtraction here
 *       no-ops (cache_read is read off a dedicated field, then fresh =
 *       input_tokens - 0 = input_tokens) — safe passthrough.
 *   - Kimi/Moonshot:
 *       `{ prompt_tokens, completion_tokens, cached_tokens }` — top
 *       level, not nested. OpenAI-family subset convention.
 *   - DeepSeek:
 *       `{ prompt_tokens, completion_tokens, prompt_cache_hit_tokens,
 *          prompt_cache_miss_tokens }`. The `hit` field is the cached
 *       count, also a subset of `prompt_tokens`.
 *
 * If a future provider deviates (ships cached tokens ALREADY excluded
 * from input_tokens, Anthropic-style), this function will under-count
 * their fresh-input by `cache_read`. The regression test
 * `cacheMetricsIntegration.test.ts > "Codex makeUsage no longer
 * double-bills"` pins the current Codex shape so a deviation breaks
 * visibly. If you're adding a new provider, verify the shape and —
 * if needed — extend `extractCacheReadFromRawUsage` to pick a field
 * that represents cached-tokens-already-excluded (and skip the
 * subtraction by setting `rawInput` to `prompt_tokens + cache_read`).
 */
export function buildAnthropicUsageFromRawUsage(
  raw: RawUsage,
): NormalizedShimUsage {
  const cacheRead = extractCacheReadFromRawUsage(raw)
  const u = (raw ?? {}) as Record<string, unknown>
  const rawInput =
    asNumber(u.input_tokens) || asNumber(u.prompt_tokens)
  const fresh = rawInput >= cacheRead ? rawInput - cacheRead : rawInput
  const output =
    asNumber(u.output_tokens) || asNumber(u.completion_tokens)
  return {
    input_tokens: fresh,
    output_tokens: output,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: cacheRead,
  }
}

/**
 * Extract a unified CacheMetrics from POST-SHIM (Anthropic-shape) usage.
 *
 * By the time this runs, openaiShim/codexShim have already converted
 * raw provider fields into `cache_read_input_tokens` (via
 * `extractCacheReadFromRawUsage`) and adjusted `input_tokens` to be
 * "fresh only" per Anthropic convention. This function is therefore
 * deliberately provider-independent for the numeric extraction — the
 * `provider` argument is used only to surface `supported: false` for
 * providers that expose no cache data at all.
 */
export function extractCacheMetrics(
  usage: RawUsage,
): CacheMetrics {
  if (!usage || typeof usage !== 'object') return UNSUPPORTED
  const u = usage as Record<string, unknown>
  const read = asNumber(u.cache_read_input_tokens)
  const created = asNumber(u.cache_creation_input_tokens)
  const fresh = asNumber(u.input_tokens)
  // total = fresh + read + created — shim already stripped `read` out of
  // `fresh` so the three components don't double-count. This matches the
  // Anthropic convention even when the upstream was OpenAI/Kimi/DeepSeek.
  const total = read + created + fresh
  return {
    read,
    created,
    total,
    // Clamp to [0, 1]. With non-negative inputs the math guarantees
    // `read <= total` — but an upstream shim bug (e.g. future provider
    // where we accidentally read a negative `fresh`) could violate the
    // invariant. Showing a pinned `1.0` on anomalous input is clearer
    // than a nonsense ratio > 100% and safer than `null` (which would
    // hide the issue completely).
    hitRate: total > 0 ? Math.min(1, read / total) : null,
    supported: true,
  }
}

/**
 * Format a CacheMetrics value into a human-facing one-liner used by
 * `showCacheStats: 'compact'`. Stable format — snapshot-tested.
 *
 * Examples:
 *   "[Cache: 1.2k read • hit 12%]"
 *   "[Cache: N/A]"                  (unsupported provider)
 *   "[Cache: cold]"                 (supported, no reads yet)
 *
 * The `undefined` branch at the top is defensive: TypeScript enforces
 * `CacheMetrics` at call sites, but a failed API response could leave
 * the caller with nothing to render. Treat absent metrics as "no data"
 * rather than throwing on `metrics.supported`.
 */
export function formatCacheMetricsCompact(
  metrics: CacheMetrics | undefined | null,
): string {
  if (!metrics) return '[Cache: N/A]'
  if (!metrics.supported) return '[Cache: N/A]'
  if (metrics.read === 0 && metrics.created === 0) return '[Cache: cold]'
  const parts: string[] = [`${formatCompactNumber(metrics.read)} read`]
  if (metrics.hitRate !== null) {
    parts.push(`hit ${Math.round(metrics.hitRate * 100)}%`)
  }
  return `[Cache: ${parts.join(' • ')}]`
}

/**
 * Format a CacheMetrics value into a multi-field breakdown used by
 * `showCacheStats: 'full'`. Stable format — snapshot-tested.
 *
 * Example:
 *   "[Cache: read=1.2k created=340 hit=12%]"
 *
 * Same `undefined` tolerance as `formatCacheMetricsCompact` — a failed
 * API response shouldn't throw on the display path.
 */
export function formatCacheMetricsFull(
  metrics: CacheMetrics | undefined | null,
): string {
  if (!metrics) return '[Cache: N/A]'
  if (!metrics.supported) return '[Cache: N/A]'
  const parts: string[] = [
    `read=${formatCompactNumber(metrics.read)}`,
    `created=${formatCompactNumber(metrics.created)}`,
  ]
  if (metrics.hitRate !== null) {
    parts.push(`hit=${Math.round(metrics.hitRate * 100)}%`)
  } else {
    parts.push('hit=n/a')
  }
  return `[Cache: ${parts.join(' ')}]`
}

// Compact 1.2k-style formatter. Duplicated here (not imported from
// utils/format.ts) because this module should stay dependency-light and
// deterministic — utils/format pulls Intl locale state which varies.
function formatCompactNumber(n: number): string {
  if (n < 1_000) return String(n)
  if (n < 1_000_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, '')}k`
  return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}m`
}

/** Sum two CacheMetrics, preserving `supported` as true only if both are. */
export function addCacheMetrics(a: CacheMetrics, b: CacheMetrics): CacheMetrics {
  // Copy elision: if either side is the unsupported sentinel, return the
  // other as-is so aggregates on a purely-unsupported session stay cheap.
  if (!a.supported && !b.supported) return UNSUPPORTED
  if (!a.supported) return b
  if (!b.supported) return a
  const read = a.read + b.read
  const created = a.created + b.created
  const total = a.total + b.total
  return {
    read,
    created,
    total,
    hitRate: total > 0 ? read / total : null,
    supported: true,
  }
}
