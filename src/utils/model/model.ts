// biome-ignore-all assist/source/organizeImports: internal-only import markers must not be reordered
/**
 * Ensure that any model codenames introduced here are also added to
 * scripts/excluded-strings.txt to avoid leaking them. Wrap any codename string
 * literals with process.env.USER_TYPE === 'ant' for Bun to remove the codenames
 * during dead code elimination
 */
import { getConfiguredOpenAIModel } from '../../services/api/providerConfig.js'
import { getMainLoopModelOverride } from '../../bootstrap/state.js'
import {
  has1mContext,
  modelSupports1M,
} from '../context.js'
import { isEnvTruthy } from '../envUtils.js'
import { getModelStrings, resolveOverriddenModel } from './modelStrings.js'
import { getSettings_DEPRECATED } from '../settings/settings.js'
import type { PermissionMode } from '../permissions/PermissionMode.js'
import { isModelAllowed } from './modelAllowlist.js'
import { type ModelAlias, isModelAlias } from './aliases.js'
import { capitalize } from '../stringUtils.js'
import {
  canonicalClaude5ModelId,
  modelRejectsDisabledThinking,
  modelRejectsForcedToolChoice,
  modelRejectsSamplingParameters,
} from './modelIdMatch.js'

export type ModelShortName = string
export type ModelName = string
export type ModelSetting = ModelName | ModelAlias | null

function normalizeModelSetting(value: unknown): ModelName | ModelAlias | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

export function getSmallFastModel(): ModelName {
  return getConfiguredOpenAIModel()
}

export function isNonCustomOpusModel(model: ModelName): boolean {
  return (
    model === getModelStrings().opus40 ||
    model === getModelStrings().opus41 ||
    model === getModelStrings().opus45 ||
    model === getModelStrings().opus46 ||
    model === getModelStrings().opus47 ||
    model === getModelStrings().opus48
  )
}

/**
 * Helper to get the model from /model (including via /config), the --model flag, environment variable,
 * or the saved settings. The returned value can be a model alias if that's what the user specified.
 * Undefined if the user didn't configure anything, in which case we fall back to
 * the default (null).
 *
 * Priority order within this function:
 * 1. Model override during session (from /model command) - highest priority
 * 2. Model override at startup (from --model flag)
 * 3. OPENAI_MODEL environment variable
 * 4. Settings (from user's saved settings)
 */
export function getUserSpecifiedModelSetting(): ModelSetting | undefined {
  let specifiedModel: ModelSetting | undefined

  const modelOverride = getMainLoopModelOverride()
  if (modelOverride !== undefined) {
    specifiedModel = modelOverride
  } else {
    const settings = getSettings_DEPRECATED() || {}
    const setting = normalizeModelSetting(settings.model)
    // OPENAI_MODEL reflete o modelo salvo pelo /model (ver applyOpenRouterConfigToEnv).
    specifiedModel = process.env.OPENAI_MODEL || setting || undefined
  }

  // Ignore the user-specified model if it's not in the availableModels allowlist.
  if (specifiedModel && !isModelAllowed(specifiedModel)) {
    return undefined
  }

  return specifiedModel
}

/**
 * Get the main loop model to use for the current session.
 *
 * Model Selection Priority Order:
 * 1. Model override during session (from /model command) - highest priority
 * 2. Model override at startup (from --model flag)
 * 3. OPENAI_MODEL environment variable
 * 4. Settings (from user's saved settings)
 * 5. Built-in default
 *
 * @returns The resolved model name to use
 */
export function getMainLoopModel(): ModelName {
  const model = getUserSpecifiedModelSetting()
  if (model !== undefined && model !== null) {
    return parseUserSpecifiedModel(model)
  }
  return getDefaultMainLoopModel()
}

export function getBestModel(): ModelName {
  return getDefaultOpusModel()
}

// @[MODEL LAUNCH]: Update the default Opus model (3P providers may lag so keep defaults unchanged).
export function getDefaultOpusModel(): ModelName {
  return getConfiguredOpenAIModel()
}

// @[MODEL LAUNCH]: Update the default Sonnet model (3P providers may lag so keep defaults unchanged).
export function getDefaultSonnetModel(): ModelName {
  return getConfiguredOpenAIModel()
}

// @[MODEL LAUNCH]: Update the default Haiku model (3P providers may lag so keep defaults unchanged).
export function getDefaultHaikuModel(): ModelName {
  return getConfiguredOpenAIModel()
}

/**
 * Get the model to use for runtime, depending on the runtime context.
 * @param params Subset of the runtime context to determine the model to use.
 * @returns The model to use
 */
export function getRuntimeMainLoopModel(params: {
  permissionMode: PermissionMode
  mainLoopModel: string
  exceeds200kTokens?: boolean
}): ModelName {
  const { permissionMode, mainLoopModel, exceeds200kTokens = false } = params

  // opusplan uses Opus in plan mode without [1m] suffix.
  if (
    getUserSpecifiedModelSetting() === 'opusplan' &&
    permissionMode === 'plan' &&
    !exceeds200kTokens
  ) {
    return getDefaultOpusModel()
  }

  // sonnetplan by default
  if (getUserSpecifiedModelSetting() === 'haiku' && permissionMode === 'plan') {
    return getDefaultSonnetModel()
  }

  return mainLoopModel
}

/** Modelo padrão da sessão: o configurado para o OpenRouter. */
export function getDefaultMainLoopModelSetting(): ModelName | ModelAlias {
  return getConfiguredOpenAIModel()
}

/**
 * Synchronous operation to get the default main loop model to use
 * (bypassing any user-specified values).
 */
export function getDefaultMainLoopModel(): ModelName {
  return parseUserSpecifiedModel(getDefaultMainLoopModelSetting())
}

// @[MODEL LAUNCH]: Add a canonical name mapping for the new model below.
/**
 * Pure string-match that strips date/provider suffixes from a first-party model
 * name. Input must already be a 1P-format ID (e.g. 'claude-3-7-sonnet-20250219',
 * 'us.anthropic.claude-opus-4-6-v1:0'). Does not touch settings, so safe at
 * module top-level (see MODEL_COSTS in modelCost.ts).
 */
export function firstPartyNameToCanonical(name: ModelName): ModelShortName {
  name = name.toLowerCase()
  const claude5 = canonicalClaude5ModelId(name)
  if (claude5) {
    return claude5
  }
  // Special cases for Claude 4+ models to differentiate versions
  // Order matters: check more specific versions first (4-8 before 4-7 before 4-6 before 4-5 before 4)
  if (name.includes('claude-opus-4-8')) {
    return 'claude-opus-4-8'
  }
  if (name.includes('claude-opus-4-7')) {
    return 'claude-opus-4-7'
  }
  if (name.includes('claude-opus-4-6')) {
    return 'claude-opus-4-6'
  }
  if (name.includes('claude-opus-4-5')) {
    return 'claude-opus-4-5'
  }
  if (name.includes('claude-opus-4-1')) {
    return 'claude-opus-4-1'
  }
  if (name.includes('claude-opus-4')) {
    return 'claude-opus-4'
  }
  if (name.includes('claude-sonnet-4-6')) {
    return 'claude-sonnet-4-6'
  }
  if (name.includes('claude-sonnet-4-5')) {
    return 'claude-sonnet-4-5'
  }
  if (name.includes('claude-sonnet-4')) {
    return 'claude-sonnet-4'
  }
  if (name.includes('claude-haiku-4-5')) {
    return 'claude-haiku-4-5'
  }
  // Claude 3.x models use a different naming scheme (claude-3-{family})
  if (name.includes('claude-3-7-sonnet')) {
    return 'claude-3-7-sonnet'
  }
  if (name.includes('claude-3-5-sonnet')) {
    return 'claude-3-5-sonnet'
  }
  if (name.includes('claude-3-5-haiku')) {
    return 'claude-3-5-haiku'
  }
  if (name.includes('claude-3-opus')) {
    return 'claude-3-opus'
  }
  if (name.includes('claude-3-sonnet')) {
    return 'claude-3-sonnet'
  }
  if (name.includes('claude-3-haiku')) {
    return 'claude-3-haiku'
  }
  const match = name.match(/(claude-(\d+-\d+-)?\w+)/)
  if (match && match[1]) {
    return match[1]
  }
  // Fall back to the original name if no pattern matches
  return name
}

/**
 * Maps a full model string to a shorter canonical version that's unified across 1P and 3P providers.
 * For example, 'claude-3-5-haiku-20241022' and 'us.anthropic.claude-3-5-haiku-20241022-v1:0'
 * would both be mapped to 'claude-3-5-haiku'.
 * @param fullModelName The full model name (e.g., 'claude-3-5-haiku-20241022')
 * @returns The short name (e.g., 'claude-3-5-haiku') if found, or the original name if no mapping exists
 */
export function getCanonicalName(fullModelName: ModelName): ModelShortName {
  // Resolve overridden model IDs (e.g. Bedrock ARNs) back to canonical names.
  // resolved is always a 1P-format ID, so firstPartyNameToCanonical can handle it.
  return firstPartyNameToCanonical(resolveOverriddenModel(fullModelName))
}

/**
 * Override-aware capability checks: inspect both the literal model id and its
 * `getCanonicalName()` result so opaque `modelOverrides` targets (such as
 * Bedrock inference-profile ARNs) inherit the underlying model's API rules
 * while keeping the provider-specific id for outgoing requests.
 */
export function isForcedToolChoiceRejected(model: ModelName): boolean {
  const normalizedModel = normalizeModelStringForAPI(model)
  return (
    modelRejectsForcedToolChoice(model) ||
    modelRejectsForcedToolChoice(getCanonicalName(normalizedModel))
  )
}

export function isSamplingParametersRejected(model: ModelName): boolean {
  const normalizedModel = normalizeModelStringForAPI(model)
  return (
    modelRejectsSamplingParameters(model) ||
    modelRejectsSamplingParameters(getCanonicalName(normalizedModel))
  )
}

export function isDisabledThinkingRejected(model: ModelName): boolean {
  const normalizedModel = normalizeModelStringForAPI(model)
  return (
    modelRejectsDisabledThinking(model) ||
    modelRejectsDisabledThinking(getCanonicalName(normalizedModel))
  )
}

// @[MODEL LAUNCH]: Update the default model description strings shown to users.
export function getClaudeAiUserDefaultModelDescription(
  fastMode = false,
): string {
  return 'Sonnet 4.6 · Best for everyday tasks'
}

export function renderDefaultModelSetting(
  setting: ModelName | ModelAlias,
): string {
  if (setting === 'opusplan') {
    return 'Opus 4.8 in plan mode, else Sonnet 4.6'
  }
  return renderModelName(parseUserSpecifiedModel(setting))
}

export function getOpus46PricingSuffix(
  fastMode: boolean,
  model: string = getModelStrings().opus48,
): string {
  return ''
}

export function isOpus1mMergeEnabled(): boolean {
  return false
}

export function renderModelSetting(setting: ModelName | ModelAlias): string {
  if (setting === 'opusplan') {
    return 'Opus Plan'
  }
  if (isModelAlias(setting)) {
    return capitalize(setting)
  }
  return renderModelName(setting)
}

// @[MODEL LAUNCH]: Add display name cases for the new model (base + [1m] variant if applicable).
/**
 * Returns a human-readable display name for known public models, or null
 * if the model is not recognized as a public model.
 */
export function getPublicModelDisplayName(model: ModelName): string | null {
  // Return display names for modelos conhecidos
  const modelNames: Record<string, string> = {
    'gpt-5.6-sol': 'GPT-5.6 Sol',
    'gpt-5.6-terra': 'GPT-5.6 Terra',
    'gpt-5.6-luna': 'GPT-5.6 Luna',
    'gpt-5.5': 'GPT-5.5',
    'gpt-5.5-mini': 'GPT-5.5 mini',
    'gpt-5.4': 'GPT-5.4',
    'gpt-5.4-mini': 'GPT-5.4 mini',
    'gpt-5.3-codex': 'GPT-5.3 Codex',
    'gpt-5.2-codex': 'GPT-5.2 Codex',
    'gpt-5.2': 'GPT-5.2',
    'gpt-5.1-codex': 'GPT-5.1 Codex',
    'gpt-5.1-codex-max': 'GPT-5.1 Codex max',
    'gpt-5.1-codex-mini': 'GPT-5.1 Codex mini',
    'gpt-4o': 'GPT-4o',
    'gpt-4.1': 'GPT-4.1',
    'claude-opus-4.6': 'Claude Opus 4.6',
    'claude-opus-4.5': 'Claude Opus 4.5',
    'claude-sonnet-4.6': 'Claude Sonnet 4.6',
    'claude-sonnet-4.5': 'Claude Sonnet 4.5',
    'claude-haiku-4.5': 'Claude Haiku 4.5',
    'gemini-3.1-pro-preview': 'Gemini 3.1 Pro Preview',
    'gemini-3-flash-preview': 'Gemini 3 Flash',
    'gemini-2.5-pro': 'Gemini 2.5 Pro',
    'grok-code-fast-1': 'Grok Build 0.1',
    'grok-build-0.1': 'Grok Build 0.1',
    'grok-4.20': 'Grok 4.20 Reasoning',
    'grok-4.20-0309-reasoning': 'Grok 4.20 Reasoning',
    'grok-4.20-0309-non-reasoning': 'Grok 4.20 Non-Reasoning',
  }
  if (modelNames[model]) {
    return modelNames[model]
  }
  return null
}


export function renderModelName(model: ModelName): string {
  const publicName = getPublicModelDisplayName(model)
  if (publicName) {
    return publicName
  }
  return model
}

/**
 * Returns a safe author name for public display (e.g., in git commit trailers).
 * Returns "Claude {ModelName}" for publicly known models, or "Claude ({model})"
 * for unknown/internal models so the exact model name is preserved.
 *
 * @param model The full model name
 * @returns "Claude {ModelName}" for public models, or "Claude ({model})" for non-public models
 */
export function getPublicModelName(model: ModelName): string {
  const publicName = getPublicModelDisplayName(model)
  if (publicName) {
    return `Claude ${publicName}`
  }
  return `Claude (${model})`
}

/**
 * Returns a full model name for use in this session, possibly after resolving
 * a model alias.
 *
 * This function intentionally does not support version numbers to align with
 * the model switcher.
 *
 * Supports [1m] suffix on any model alias (e.g., haiku[1m], sonnet[1m]) to enable
 * 1M context window without requiring each variant to be in MODEL_ALIASES.
 *
 * @param modelInput The model alias or name provided by the user.
 */
export function parseUserSpecifiedModel(
  modelInput: ModelName | ModelAlias,
): ModelName {
  const modelInputTrimmed = normalizeModelSetting(modelInput)
  if (!modelInputTrimmed) {
    return getDefaultSonnetModel()
  }
  const normalizedModel = modelInputTrimmed.toLowerCase()

  // Separate "the [1m] tag is present in the input" from "1M context is active".
  // The tag must ALWAYS be stripped before alias/model matching, otherwise an
  // aliased request like `sonnet[1m]` fails to resolve to its base model. Whether
  // to re-append the tag depends on has1mContext, which returns false when 1M is
  // disabled (OPENCLAUDE_DISABLE_1M_CONTEXT) — in that case the request resolves
  // to the base model with the tag dropped, not left as an unresolved alias.
  const hasTagSyntax = /\[1m]$/i.test(normalizedModel)
  const has1mTag = has1mContext(normalizedModel)
  const modelString = hasTagSyntax
    ? normalizedModel.replace(/\[1m]$/i, '').trim()
    : normalizedModel

  // Re-apply the [1m] tag policy to a resolved model. The resolved value may
  // itself carry a [1m] suffix — e.g. a custom default override like
  // OPENAI_MODEL=modelo[1m] baked into getDefaultSonnetModel().
  // Strip whatever tag is present, then re-attach [1m] only when a tag was
  // requested (on the user input OR the resolved default) AND 1M context is
  // enabled. This guarantees OPENCLAUDE_DISABLE_1M_CONTEXT drops the tag no
  // matter where it came from, while still honoring an env default's opt-in.
  const applyOneMTag = (resolved: ModelName): ModelName => {
    const base = resolved.replace(/\[1m]$/i, '').trim()
    return has1mTag || has1mContext(resolved) ? base + '[1m]' : base
  }

  if (isModelAlias(modelString)) {
    switch (modelString) {
      case 'opusplan':
        return applyOneMTag(getDefaultSonnetModel()) // Sonnet is default, Opus in plan mode
      case 'sonnet':
        return applyOneMTag(getDefaultSonnetModel())
      case 'haiku':
        return applyOneMTag(getDefaultHaikuModel())
      case 'opus':
        return applyOneMTag(getDefaultOpusModel())
      case 'best':
        return applyOneMTag(getBestModel())
      default:
    }
  }

  // Bare gpt-5.6 resolves to the flagship tier (Sol), like the Codex CLI.
  // Resolving here — not just in the request-time alias map — keeps the
  // runtime model id on the tier that has real descriptor metadata, so
  // context-window sizing and display names don't fall back to defaults.
  // Match on the base name so a ?reasoning=/?thinking= query suffix does not
  // defeat the rewrite; the query is preserved on the resolved tier id and a
  // [1m] tag stays TRAILING (after the query, mirroring the input form) so
  // downstream query parsing sees `?reasoning=...` intact — request-time
  // parsing (parseModelDescriptor) strips the trailing tag itself.
  if (modelString === 'gpt-5.6' || modelString.startsWith('gpt-5.6?')) {
    const query = modelString.slice('gpt-5.6'.length)
    return 'gpt-5.6-sol' + query + (has1mTag ? '[1m]' : '')
  }

  // Preserve original case for custom model names (e.g., Azure Foundry deployment IDs).
  // Strip a present [1m] suffix (maintaining base-model case) and re-append it
  // only when 1M is active — when disabled, a custom `mydeploy[1m]` must resolve
  // to the base `mydeploy`, not an unservable `mydeploy[1m]` model id.
  if (hasTagSyntax) {
    return (
      modelInputTrimmed.replace(/\[1m\]$/i, '').trim() +
      (has1mTag ? '[1m]' : '')
    )
  }
  return modelInputTrimmed
}

/**
 * Resolves a skill's `model:` frontmatter against the current model, carrying
 * the `[1m]` suffix over when the target family supports it.
 *
 * A skill author writing `model: opus` means "use opus-class reasoning" — not
 * "downgrade to 200K". If the user is on opus[1m] at 230K tokens and invokes a
 * skill with `model: opus`, passing the bare alias through drops the effective
 * context window from 1M to 200K, which trips autocompact at 23% apparent usage
 * and surfaces "Context limit reached" even though nothing overflowed.
 *
 * We only carry [1m] when the target actually supports it (sonnet/opus). A skill
 * with `model: haiku` on a 1M session still downgrades — haiku has no 1M variant,
 * so the autocompact that follows is correct. Skills that already specify [1m]
 * are left untouched.
 */
export function resolveSkillModelOverride(
  skillModel: string,
  currentModel: string,
): string {
  if (has1mContext(skillModel) || !has1mContext(currentModel)) {
    return skillModel
  }
  // modelSupports1M matches on canonical IDs ('claude-opus-4-6', 'claude-sonnet-4');
  // a bare 'opus' alias falls through getCanonicalName unmatched. Resolve first.
  if (modelSupports1M(parseUserSpecifiedModel(skillModel))) {
    return skillModel + '[1m]'
  }
  return skillModel
}



/**
 * Opt-out for the legacy Opus 4.0/4.1 → current Opus remap.
 */
export function isLegacyModelRemapEnabled(): boolean {
  return !isEnvTruthy(process.env.OPENCLAUDE_DISABLE_LEGACY_MODEL_REMAP)
}

export function modelDisplayString(model: ModelSetting): string {
  if (model === null) {
    return `Default (${getDefaultMainLoopModel()})`
  }
  const resolvedModel = parseUserSpecifiedModel(model)
  return model === resolvedModel ? resolvedModel : `${model} (${resolvedModel})`
}

// @[MODEL LAUNCH]: Add a marketing name mapping for the new model below.
export function getMarketingNameForModel(modelId: string): string | undefined {
  const has1m = modelId.toLowerCase().includes('[1m]')
  const canonical = getCanonicalName(modelId)
  switch (canonicalClaude5ModelId(canonical)) {
    case 'claude-fable-5-2':
      return 'Fable 5.2'
    case 'claude-opus-5-5':
      return 'Opus 5.5'
    case 'claude-opus-5':
      return 'Opus 5'
    case 'claude-sonnet-5-5':
      return 'Sonnet 5.5'
    case 'claude-sonnet-5':
      return 'Sonnet 5'
    case 'claude-haiku-5-5':
      return 'Haiku 5.5'
    default:
      break
  }

  if (canonical.includes('claude-opus-4-8')) {
    return has1m ? 'Opus 4.8 (with 1M context)' : 'Opus 4.8'
  }
  if (canonical.includes('claude-opus-4-7')) {
    return has1m ? 'Opus 4.7 (with 1M context)' : 'Opus 4.7'
  }
  if (canonical.includes('claude-opus-4-6')) {
    return has1m ? 'Opus 4.6 (with 1M context)' : 'Opus 4.6'
  }
  if (canonical.includes('claude-opus-4-5')) {
    return 'Opus 4.5'
  }
  if (canonical.includes('claude-opus-4-1')) {
    return 'Opus 4.1'
  }
  if (canonical.includes('claude-opus-4')) {
    return 'Opus 4'
  }
  if (canonical.includes('claude-sonnet-4-6')) {
    return has1m ? 'Sonnet 4.6 (with 1M context)' : 'Sonnet 4.6'
  }
  if (canonical.includes('claude-sonnet-4-5')) {
    return has1m ? 'Sonnet 4.5 (with 1M context)' : 'Sonnet 4.5'
  }
  if (canonical.includes('claude-sonnet-4')) {
    return has1m ? 'Sonnet 4 (with 1M context)' : 'Sonnet 4'
  }
  if (canonical.includes('claude-3-7-sonnet')) {
    return 'Claude 3.7 Sonnet'
  }
  if (canonical.includes('claude-3-5-sonnet')) {
    return 'Claude 3.5 Sonnet'
  }
  if (canonical.includes('claude-haiku-4-5')) {
    return 'Haiku 4.5'
  }
  if (canonical.includes('claude-3-5-haiku')) {
    return 'Claude 3.5 Haiku'
  }

  return undefined
}

export function normalizeModelStringForAPI(model: string): string {
  return model.replace(/\[(1|2)m\]/gi, '')
}
