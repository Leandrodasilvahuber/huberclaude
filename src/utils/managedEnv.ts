import { clearCACertsCache } from './caCerts.js'
import { getGlobalConfig } from './config.js'
import { canonicalizeEnvKeys } from './envRebrand.js'
import { isEnvTruthy } from './envUtils.js'
import {
  isCodeModeEnvKey,
  isProviderManagedEnvVar,
  SAFE_ENV_VARS,
} from './managedEnvConstants.js'
import { clearMTLSCache } from './mtls.js'
import { clearProxyCache, configureGlobalAgents } from './proxy.js'
import { applyOpenRouterConfigToEnv } from './openclaudeConfig.js'
import { isSettingSourceEnabled } from './settings/constants.js'
import {
  getSettings_DEPRECATED,
  getSettingsForSource,
} from './settings/settings.js'

/**
 * When the host owns inference routing (sets
 * OPENCLAUDE_PROVIDER_MANAGED_BY_HOST in spawn env), strip
 * provider-selection / model-default vars from settings-sourced env so a
 * user's ~/.claude/settings.json can't redirect requests away from the
 * host-configured provider.
 */
function withoutHostManagedProviderVars(
  env: Record<string, string> | undefined,
): Record<string, string> {
  if (!env) return {}
  if (!isEnvTruthy(process.env.OPENCLAUDE_PROVIDER_MANAGED_BY_HOST)) {
    return env
  }
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(env)) {
    if (!isProviderManagedEnvVar(key)) {
      out[key] = value
    }
  }
  return out
}

/**
 * Snapshot of env keys present before any settings.env is applied — for CCD,
 * these are the keys the desktop host set to orchestrate the subprocess.
 * Settings must not override them (OTEL_LOGS_EXPORTER=console would corrupt
 * the stdio JSON-RPC transport). Keys added LATER by user/project settings
 * are not in this set, so mid-session settings.json changes still apply.
 * Lazy-captured on first applySafeConfigEnvironmentVariables() call.
 */
let ccdSpawnEnvKeys: Set<string> | null | undefined

function withoutCcdSpawnEnvKeys(
  env: Record<string, string>,
): Record<string, string> {
  if (!ccdSpawnEnvKeys) return env
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(env)) {
    if (!ccdSpawnEnvKeys.has(key)) out[key] = value
  }
  return out
}

/**
 * Compose the strip filters applied to every settings-sourced env object.
 */
function filterSettingsEnv(
  env: Record<string, string> | undefined,
): Record<string, string> {
  const canonical = canonicalizeEnvKeys(env)
  return withoutCcdSpawnEnvKeys(
    withoutHostManagedProviderVars(canonical),
  )
}

/**
 * Keep project/local settings from injecting the Code Mode key into the
 * process environment while preserving the user, flag, and policy cascade.
 * Interactive activation separately uses the original process snapshot and
 * trusted user settings.
 */
function withoutProjectScopedCodeModeEnv(
  env: Record<string, string> | undefined,
): Record<string, string> {
  if (!env) return {}
  const canonical = canonicalizeEnvKeys(env)
  if (!Object.keys(canonical).some(isCodeModeEnvKey)) return canonical
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(canonical)) {
    if (!isCodeModeEnvKey(key)) out[key] = value
  }
  // Settings env keys preserve casing and Windows treats variable names
  // case-insensitively, so reconstruction keeps the exact key casing the
  // winning trusted source used.
  let nonProjectKey: string | undefined
  let nonProjectValue: string | undefined
  for (const source of TRUSTED_SETTING_SOURCES) {
    if (!isSettingSourceEnabled(source)) continue
    for (const [key, value] of Object.entries(
      canonicalizeEnvKeys(getSettingsForSource(source)?.env),
    )) {
      if (isCodeModeEnvKey(key)) {
        nonProjectKey = key
        nonProjectValue = value
      }
    }
  }
  if (nonProjectKey !== undefined && nonProjectValue !== undefined) {
    out[nonProjectKey] = nonProjectValue
  }
  return out
}

/**
 * Trusted setting sources whose env vars can be applied before the trust dialog.
 *
 * - userSettings (~/.claude/settings.json): controlled by the user, not project-specific
 * - flagSettings (--settings CLI flag or SDK inline settings): explicitly passed by the user
 * - policySettings (managed settings from enterprise API or local managed-settings.json):
 *   controlled by IT/admin (highest priority, cannot be overridden)
 *
 * Project-scoped sources (projectSettings, localSettings) are excluded because they live
 * inside the project directory and could be committed by a malicious actor to redirect
 * traffic (e.g., OPENAI_BASE_URL) to an attacker-controlled server.
 */
const TRUSTED_SETTING_SOURCES = [
  'userSettings',
  'flagSettings',
  'policySettings',
] as const

/**
 * Apply environment variables from trusted sources to process.env.
 * Called before the trust dialog so that user/enterprise env vars like
 * OPENAI_BASE_URL take effect during first-run/onboarding.
 *
 * For trusted sources (user settings, managed settings, CLI flags), ALL env vars
 * are applied — including ones like OPENAI_BASE_URL that would be dangerous
 * from project-scoped settings.
 *
 * For project-scoped sources (projectSettings, localSettings), only safe env vars
 * from the SAFE_ENV_VARS allowlist are applied. These are applied after trust is
 * fully established via applyConfigEnvironmentVariables().
 */
export function applySafeConfigEnvironmentVariables(): void {
  // Capture CCD spawn-env keys before any settings.env is applied (once).
  if (ccdSpawnEnvKeys === undefined) {
    ccdSpawnEnvKeys =
      process.env.OPENCLAUDE_ENTRYPOINT === 'claude-desktop'
        ? new Set(Object.keys(process.env))
        : null
  }

  // Global config (~/.openclaude.json) is user-controlled. In CCD mode,
  // filterSettingsEnv strips keys that were in the spawn env snapshot so
  // the desktop host's operational vars (OTEL, etc.) are not overridden.
  Object.assign(process.env, filterSettingsEnv(getGlobalConfig().env))

  // Apply ALL env vars from trusted setting sources, policySettings last.
  // Gate on isSettingSourceEnabled so SDK settingSources: [] (isolation mode)
  // doesn't get clobbered by ~/.claude/settings.json env (gh#217). policy/flag
  // sources are always enabled, so this only ever filters userSettings.
  for (const source of TRUSTED_SETTING_SOURCES) {
    if (source === 'policySettings') continue
    if (!isSettingSourceEnabled(source)) continue
    Object.assign(
      process.env,
      filterSettingsEnv(getSettingsForSource(source)?.env),
    )
  }

  Object.assign(
    process.env,
    filterSettingsEnv(getSettingsForSource('policySettings')?.env),
  )

  // Apply only safe env vars from the fully-merged settings (which includes
  // project-scoped sources). For safe vars that also exist in trusted sources,
  // the merged value (which may come from a higher-priority project source)
  // will overwrite the trusted value — this is acceptable since these vars are
  // in the safe allowlist. Only policySettings values are guaranteed to survive
  // unchanged (it has the highest merge priority in both loops) — except
  // provider-routing vars, which filterSettingsEnv strips from every source
  // when OPENCLAUDE_PROVIDER_MANAGED_BY_HOST is set.
  const settingsEnv = filterSettingsEnv(
    withoutProjectScopedCodeModeEnv(getSettings_DEPRECATED()?.env),
  )
  for (const [key, value] of Object.entries(settingsEnv)) {
    if (SAFE_ENV_VARS.has(key.toUpperCase())) {
      process.env[key] = value
    }
  }

  // HuberClaude is OpenRouter-only: a saved OpenRouter config wins over
  // settings env and provider profiles. Otherwise apply the active provider
  // profile only when startup did not explicitly select a provider.
  applyOpenRouterConfigToEnv()
}

/**
 * Apply environment variables from settings to process.env.
 * This applies ALL environment variables (except provider-routing vars when
 * OPENCLAUDE_PROVIDER_MANAGED_BY_HOST is set — see filterSettingsEnv) and
 * should only be called after trust is established. This applies potentially
 * dangerous environment variables such as LD_PRELOAD, PATH, etc.
 */
export function applyConfigEnvironmentVariables(): void {
  const previousEnv = { ...process.env }
  try {
    Object.assign(process.env, filterSettingsEnv(getGlobalConfig().env))

    Object.assign(
      process.env,
      filterSettingsEnv(
        withoutProjectScopedCodeModeEnv(getSettings_DEPRECATED()?.env),
      ),
    )

    // Keep runtime provider/model env aligned with the saved OpenRouter config.
    applyOpenRouterConfigToEnv()
  } catch (error) {
    // Roll back this synchronous merge so the previous route and installed
    // transport agents still match the effective env.
    for (const key of new Set([...Object.keys(previousEnv), ...Object.keys(process.env)])) {
      const value = previousEnv[key]
      if (process.env[key] === value) continue
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    throw error
  }

  // Clear caches so agents are rebuilt with the new env vars
  clearCACertsCache()
  clearMTLSCache()
  clearProxyCache()

  // Reconfigure proxy/mTLS agents to pick up any proxy env vars from settings
  configureGlobalAgents()
}
