export const CODE_MODE_ENV_VAR = 'OPENCLAUDE_EXPERIMENTAL_CODE_MODE'

export function isCodeModeEnvKey(key: string): boolean {
  return key.toUpperCase() === CODE_MODE_ENV_VAR
}

/**
 * Snapshot of the process environment before any settings-sourced env is
 * applied. managedEnv.ts imports this module before every settings merge, so
 * module evaluation is the earliest reliable capture point owned by the
 * settings-env pipeline. Code Mode activation must use this snapshot rather
 * than rereading mutable process.env after settings or provider profiles run.
 */
const originalProcessEnvBeforeSettings: Readonly<
  Record<string, string | undefined>
> = Object.freeze({
  // eslint-disable-next-line custom-rules/no-process-env-top-level -- intentional pre-settings snapshot
  [CODE_MODE_ENV_VAR]: process.env[CODE_MODE_ENV_VAR],
  // Project settings must never be able to opt their own endpoint into auto mode.
  // eslint-disable-next-line custom-rules/no-process-env-top-level -- intentional pre-settings snapshot
  OPENCLAUDE_AUTO_MODE_BASE_URL: process.env.OPENCLAUDE_AUTO_MODE_BASE_URL,
})

export function getOriginalProcessEnvBeforeSettings(): Readonly<
  Record<string, string | undefined>
> {
  return originalProcessEnvBeforeSettings
}

/**
 * Environment variables that control inference routing: which provider to use,
 * which endpoint to hit, and which model IDs to send.
 *
 * When OPENCLAUDE_PROVIDER_MANAGED_BY_HOST is truthy in the spawn env, these
 * are stripped from settings-sourced env so the host's routing config isn't
 * overridden by a user's ~/.claude/settings.json.
 */
const PROVIDER_MANAGED_ENV_VARS = new Set([
  // The flag itself — settings can't unset it once the host set it
  'OPENCLAUDE_PROVIDER_MANAGED_BY_HOST',
  // Provider selection
  'OPENCLAUDE_USE_OPENAI',
  // Endpoint config (base URLs, project/resource identifiers)
  'OPENAI_BASE_URL',
  'OPENAI_API_BASE',
  // Auth
  'OPENAI_API_KEY',
  'OPENAI_API_KEYS',
  // Model defaults — often set to provider-specific ID formats
  'OPENCLAUDE_SUBAGENT_MODEL',
  'OPENAI_MODEL',
])

export function isProviderManagedEnvVar(key: string): boolean {
  const upper = key.toUpperCase()
  return PROVIDER_MANAGED_ENV_VARS.has(upper)
}

/**
 * Dangerous shell settings that can execute arbitrary shell code
 */
export const DANGEROUS_SHELL_SETTINGS = [
  'apiKeyHelper',
  'otelHeadersHelper',
  'statusLine',
] as const

/**
 * Safe environment variables that can be applied before trust dialog.
 * These are HuberClaude specific settings that don't pose security risks.
 *
 * IMPORTANT: This is the source of truth for which env vars are safe.
 * Any env var NOT in this list is considered dangerous and will trigger
 * a security dialog when set via remote managed settings.
 *
 * Dangerous env vars (NOT in this list):
 *
 * === REDIRECT TO ATTACKER-CONTROLLED SERVER ===
 * - OPENAI_BASE_URL, OPENAI_API_BASE
 * - HTTP_PROXY, HTTPS_PROXY, NO_PROXY, http_proxy, https_proxy, no_proxy
 * - OTEL_EXPORTER_OTLP_ENDPOINT, OTEL_EXPORTER_OTLP_LOGS_ENDPOINT, OTEL_EXPORTER_OTLP_METRICS_ENDPOINT
 *
 * === TRUST ATTACKER-CONTROLLED SERVER ===
 * - NODE_TLS_REJECT_UNAUTHORIZED
 * - NODE_EXTRA_CA_CERTS
 *
 * === SWITCH TO ATTACKER-CONTROLLED PROJECT ===
 * - OPENAI_API_KEY, OPENROUTER_API_KEY
 */
export const SAFE_ENV_VARS = new Set([
  'TWIGPINE_CUSTOM_MODEL_OPTION',
  'TWIGPINE_CUSTOM_MODEL_OPTION_DESCRIPTION',
  'TWIGPINE_CUSTOM_MODEL_OPTION_NAME',
  'BASH_DEFAULT_TIMEOUT_MS',
  'BASH_MAX_OUTPUT_LENGTH',
  'BASH_MAX_TIMEOUT_MS',
  'OPENCLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR',
  'OPENCLAUDE_API_KEY_HELPER_TTL_MS',
  'OPENCLAUDE_DISABLE_EXPERIMENTAL_BETAS',
  'OPENCLAUDE_DISABLE_NONESSENTIAL_TRAFFIC',
  'OPENCLAUDE_DISABLE_TERMINAL_TITLE',
  'OPENCLAUDE_ENABLE_TELEMETRY',
  'OPENCLAUDE_EXPERIMENTAL_AGENT_TEAMS',
  'OPENCLAUDE_IDE_SKIP_AUTO_INSTALL',
  'OPENCLAUDE_MAX_OUTPUT_TOKENS',
  'OPENCLAUDE_SUBAGENT_MODEL',
  'DISABLE_AUTOUPDATER',
  'DISABLE_BUG_COMMAND',
  'DISABLE_COST_WARNINGS',
  'DISABLE_ERROR_REPORTING',
  'DISABLE_FEEDBACK_COMMAND',
  'DISABLE_TELEMETRY',
  'ENABLE_TOOL_SEARCH',
  'MAX_MCP_OUTPUT_TOKENS',
  'MAX_THINKING_TOKENS',
  'MCP_TIMEOUT',
  'MCP_TOOL_TIMEOUT',
  'OTEL_EXPORTER_OTLP_HEADERS',
  'OTEL_EXPORTER_OTLP_LOGS_HEADERS',
  'OTEL_EXPORTER_OTLP_LOGS_PROTOCOL',
  'OTEL_EXPORTER_OTLP_METRICS_CLIENT_CERTIFICATE',
  'OTEL_EXPORTER_OTLP_METRICS_CLIENT_KEY',
  'OTEL_EXPORTER_OTLP_METRICS_HEADERS',
  'OTEL_EXPORTER_OTLP_METRICS_PROTOCOL',
  'OTEL_EXPORTER_OTLP_PROTOCOL',
  'OTEL_EXPORTER_OTLP_TIMEOUT',
  'OTEL_EXPORTER_OTLP_TRACES_HEADERS',
  'OTEL_LOG_TOOL_DETAILS',
  'OTEL_LOG_USER_PROMPTS',
  'OTEL_LOGS_EXPORT_INTERVAL',
  'OTEL_LOGS_EXPORTER',
  'OTEL_METRIC_EXPORT_INTERVAL',
  'OTEL_METRICS_EXPORTER',
  'OTEL_METRICS_INCLUDE_ACCOUNT_UUID',
  'OTEL_METRICS_INCLUDE_SESSION_ID',
  'OTEL_METRICS_INCLUDE_VERSION',
  'OTEL_RESOURCE_ATTRIBUTES',
  'USE_BUILTIN_RIPGREP',
])
