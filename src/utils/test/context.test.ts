import { afterEach, beforeEach, expect, mock, spyOn, test } from 'bun:test'
import { acquireSharedMutationLock, releaseSharedMutationLock } from '../../test/sharedMutationLock.js'
import { snapshotEnv } from '../../test/envSnapshot.js'

import { getMaxOutputTokensForModel } from '../../services/api/claude.ts'
import { resetGrowthBook } from '../../services/analytics/growthbook.js'
import { resolveOpenAIShimRuntimeContext } from '../../integrations/runtimeMetadata.ts'
import {
  calculateContextPercentages,
  getContextWindowForModel,
  getModelMaxOutputTokens,
  modelSupports1M,
  clearSessionContextWindowOverride,
  resolveContextWindowForModel,
} from '../context.ts'
import { parseUserSpecifiedModel } from '../model/model.js'

const contextEnvKeys = [
  'OPENCLAUDE_USE_GEMINI_VERTEX',
  'OPENCLAUDE_USE_GEMINI',
  'OPENCLAUDE_USE_OPENAI',
  'OPENCLAUDE_MAX_OUTPUT_TOKENS',
  'OPENCLAUDE_OPENAI_CONTEXT_WINDOWS',
  'OPENCLAUDE_OPENAI_MAX_OUTPUT_TOKENS',
  'OPENAI_BASE_URL',
  'OPENAI_API_BASE',
  'OPENAI_API_KEY',
  'AIMLAPI_API_KEY',
  'OPENAI_MODEL',
  'OPENCLAUDE_PROVIDER_PROFILE_ENV_APPLIED',
  'OPENCLAUDE_PROVIDER_PROFILE_ENV_APPLIED_ID',
  'MINIMAX_API_KEY',
  'XAI_API_KEY',
  'LONGCAT_API_KEY',
  'OPENCLAUDE_MAX_CONTEXT_TOKENS',
  'USER_TYPE',
  'OPENCLAUDE_MAX_TURNS',
  'CLAUDE_CODE_MAX_TURNS',
  'GEMINI_MODEL',
  'ANTHROPIC_DEFAULT_OPUS_MODEL',
  'OPENCLAUDE_USE_FOUNDRY',
  'NVIDIA_NIM',
  'NVIDIA_API_KEY',
] as const

let restoreContextEnv: () => void
let restoreFeatureFlagsEnv: () => void

beforeEach(async () => {
  await acquireSharedMutationLock('context.test.ts')
  clearSessionContextWindowOverride()
  restoreContextEnv = snapshotEnv(contextEnvKeys, { clear: true })
  // Isolate the GrowthBook feature-flag loader: getMaxOutputTokensForModel
  // consults the tengu_otk_slot_v1 cap flag, which the loader would otherwise
  // read from the developer's real flag overrides. Point at a nonexistent
  // path (highest loader priority) and drop the cache so flags resolve to
  // defaults for every assertion in this file. Snapshot the variable right
  // before overriding it so teardown restores the pre-setup value.
  restoreFeatureFlagsEnv = snapshotEnv(['OPENCLAUDE_FEATURE_FLAGS_FILE'])
  process.env.OPENCLAUDE_FEATURE_FLAGS_FILE =
    '/nonexistent/openclaude-context-feature-flags.json'
  resetGrowthBook()
})

afterEach(() => {
  try {
    restoreFeatureFlagsEnv()
    resetGrowthBook()
    restoreContextEnv()
  } finally {
    clearSessionContextWindowOverride()
    releaseSharedMutationLock()
  }
})

test('calculateContextPercentages preserves tiny nonzero usage', () => {
  expect(
    calculateContextPercentages(
      {
        input_tokens: 1,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 0,
      },
      1_000_000,
    ),
  ).toEqual({
    used: 0.01,
    remaining: 99.99,
  })
})

test('gpt-4o uses provider-specific context and output caps', () => {
  process.env.OPENCLAUDE_USE_OPENAI = '1'
  delete process.env.OPENCLAUDE_MAX_OUTPUT_TOKENS
  delete process.env.OPENAI_MODEL

  expect(getContextWindowForModel('gpt-4o')).toBe(128_000)
  expect(getModelMaxOutputTokens('gpt-4o')).toEqual({
    default: 16_384,
    upperLimit: 16_384,
  })
  expect(getMaxOutputTokensForModel('gpt-4o')).toBe(16_384)
})

test('gpt-4o clamps oversized max output overrides to the provider limit', () => {
  process.env.OPENCLAUDE_USE_OPENAI = '1'
  process.env.OPENCLAUDE_MAX_OUTPUT_TOKENS = '32000'
  delete process.env.OPENAI_MODEL

  expect(getMaxOutputTokensForModel('gpt-4o')).toBe(16_384)
})

test('gpt-5.5 uses conservative Codex-route context window (issue #1118)', () => {
  process.env.OPENCLAUDE_USE_OPENAI = '1'
  delete process.env.OPENCLAUDE_MAX_OUTPUT_TOKENS
  delete process.env.OPENAI_MODEL

  // gpt-5.5 is primarily routed through the Codex transport in this repo
  // (see src/services/api/providerConfig.ts). The 1.05M API descriptor value
  // caused /context to under-report and auto-compact to fire too late,
  // resulting in mid-turn 500s. The descriptor is pinned to the Codex
  // effective limit until provider-aware context windows land.
  expect(getContextWindowForModel('gpt-5.5')).toBe(272_000)
})

test('gpt-5.4 family uses provider-specific context and output caps', () => {
  process.env.OPENCLAUDE_USE_OPENAI = '1'
  delete process.env.OPENCLAUDE_MAX_OUTPUT_TOKENS
  delete process.env.OPENAI_MODEL

  expect(getContextWindowForModel('gpt-5.4')).toBe(1_050_000)
  expect(getModelMaxOutputTokens('gpt-5.4')).toEqual({
    default: 128_000,
    upperLimit: 128_000,
  })

  expect(getContextWindowForModel('gpt-5.4-mini')).toBe(400_000)
  expect(getModelMaxOutputTokens('gpt-5.4-mini')).toEqual({
    default: 128_000,
    upperLimit: 128_000,
  })

  expect(getContextWindowForModel('gpt-5.4-nano')).toBe(400_000)
  expect(getModelMaxOutputTokens('gpt-5.4-nano')).toEqual({
    default: 128_000,
    upperLimit: 128_000,
  })
})

test('gpt-5.4 family keeps large max output overrides within provider limits', () => {
  process.env.OPENCLAUDE_USE_OPENAI = '1'
  process.env.OPENCLAUDE_MAX_OUTPUT_TOKENS = '200000'

  expect(getMaxOutputTokensForModel('gpt-5.4')).toBe(128_000)
  expect(getMaxOutputTokensForModel('gpt-5.4-mini')).toBe(128_000)
  expect(getMaxOutputTokensForModel('gpt-5.4-nano')).toBe(128_000)
})

test('unknown openai-compatible models use the 128k fallback window (not 8k, see #635)', () => {
  process.env.OPENCLAUDE_USE_OPENAI = '1'
  delete process.env.OPENCLAUDE_MAX_OUTPUT_TOKENS
  delete process.env.OPENAI_MODEL

  expect(getContextWindowForModel('some-unknown-3p-model')).toBe(128_000)
})

test('resolveContextWindowForModel reports the precedence step that won', () => {
  process.env.OPENCLAUDE_USE_OPENAI = '1'

  expect(resolveContextWindowForModel('some-unknown-3p-model')).toEqual({
    contextWindow: 128_000,
    source: 'fallback',
  })

  // An explicit 128k limit is the same number but not the fallback.
  process.env.OPENCLAUDE_OPENAI_CONTEXT_WINDOWS = JSON.stringify({
    'some-unknown-3p-model': 128_000,
  })
  expect(resolveContextWindowForModel('some-unknown-3p-model')).toEqual({
    contextWindow: 128_000,
    source: 'env-exact',
  })

  setSessionContextWindowOverride('some-unknown-3p-model', 64_000)
  expect(resolveContextWindowForModel('some-unknown-3p-model')).toEqual({
    contextWindow: 64_000,
    source: 'session-override',
  })
})

test('unknown openai-compatible model fallback logs one debug warning and no console errors', async () => {
  process.env.OPENCLAUDE_USE_OPENAI = '1'
  delete process.env.OPENCLAUDE_MAX_OUTPUT_TOKENS
  delete process.env.OPENAI_MODEL

  const actualDebugModule = await import('../debug.js')
  const logForDebugging = spyOn(
    actualDebugModule,
    'logForDebugging',
  ).mockImplementation((_message, _options) => {})
  logForDebugging.mockClear()

  const originalConsoleError = console.error
  const consoleError = mock(() => {})
  console.error = consoleError
  try {
    const contextModule = await import(
      `../context.ts?contextDedupe=${Date.now()}-${Math.random()}`
    )

    expect(
      contextModule.getContextWindowForModel('another-unknown-3p-model'),
    ).toBe(128_000)
    expect(
      contextModule.getContextWindowForModel('another-unknown-3p-model'),
    ).toBe(128_000)
    expect(consoleError).not.toHaveBeenCalled()
    const contextWarnings = logForDebugging.mock.calls.filter(
      ([message, options]) =>
        typeof message === 'string' &&
        message.startsWith('[context] Warning:') &&
        options?.level === 'warn',
    )
    expect(contextWarnings).toHaveLength(1)
  } finally {
    console.error = originalConsoleError
    mock.restore()
  }
})

test('OpenAI-compatible custom model limits honor documented env overrides', () => {
  process.env.OPENCLAUDE_USE_OPENAI = '1'
  process.env.OPENCLAUDE_OPENAI_CONTEXT_WINDOWS = JSON.stringify({
    'custom-model': 262_144,
  })
  process.env.OPENCLAUDE_OPENAI_MAX_OUTPUT_TOKENS = JSON.stringify({
    'custom-model': 12_288,
  })

  expect(getContextWindowForModel('custom-model')).toBe(262_144)
  expect(getModelMaxOutputTokens('custom-model')).toEqual({
    default: 12_288,
    upperLimit: 12_288,
  })
})

test('OpenAI-compatible env overrides take precedence over integration metadata', () => {
  process.env.OPENCLAUDE_USE_OPENAI = '1'
  process.env.OPENCLAUDE_OPENAI_CONTEXT_WINDOWS = JSON.stringify({
    'gpt-4o': 64_000,
  })
  process.env.OPENCLAUDE_OPENAI_MAX_OUTPUT_TOKENS = JSON.stringify({
    'gpt-4o': 4_096,
  })

  expect(getContextWindowForModel('gpt-4o')).toBe(64_000)
  expect(getModelMaxOutputTokens('gpt-4o')).toEqual({
    default: 4_096,
    upperLimit: 4_096,
  })
})

test('GLM-5.3-Flash direct limits do not leak to OpenRouter', () => {
  process.env.OPENCLAUDE_USE_OPENAI = '1'
  process.env.OPENAI_BASE_URL = 'https://openrouter.ai/api/v1'
  delete process.env.OPENCLAUDE_MAX_OUTPUT_TOKENS

  expect(getContextWindowForModel('glm-5.3-flash')).toBe(128_000)
  expect(getModelMaxOutputTokens('glm-5.3-flash')).toEqual({
    default: 32_000,
    upperLimit: 128_000,
  })
})

test('modelSupports1M recognizes the current default Opus (4.8) as 1M-capable', () => {
  const original = process.env.OPENCLAUDE_DISABLE_1M_CONTEXT
  delete process.env.OPENCLAUDE_DISABLE_1M_CONTEXT
  try {
    // Regression: the firstParty default session model is claude-opus-4-8[1m]
    // (getDefaultMainLoopModelSetting), so dropping 4.8 here downgrades a 1M
    // session to 200K and trips a spurious "Context limit reached" — exactly
    // what resolveSkillModelOverride relies on this predicate to prevent.
    expect(modelSupports1M('claude-opus-4-8')).toBe(true)
    expect(modelSupports1M('claude-opus-4-8[1m]')).toBe(true)
    expect(modelSupports1M('claude-opus-4-7')).toBe(true)
    expect(modelSupports1M('claude-opus-4-7[1m]')).toBe(true)
    // Existing 1M models must keep working.
    expect(modelSupports1M('claude-opus-4-6')).toBe(true)
    expect(modelSupports1M('claude-sonnet-4-6')).toBe(true)
    expect(modelSupports1M('claude-sonnet-4-5')).toBe(true)
    // Models without a 1M variant must stay false.
    expect(modelSupports1M('claude-opus-4-1')).toBe(false)
    expect(modelSupports1M('claude-opus-4-0')).toBe(false)
    expect(modelSupports1M('claude-3-5-haiku')).toBe(false)
  } finally {
    if (original === undefined) {
      delete process.env.OPENCLAUDE_DISABLE_1M_CONTEXT
    } else {
      process.env.OPENCLAUDE_DISABLE_1M_CONTEXT = original
    }
  }
})

test('modelSupports1M honors the 1M disable switch even for Opus 4.7', () => {
  const original = process.env.OPENCLAUDE_DISABLE_1M_CONTEXT
  process.env.OPENCLAUDE_DISABLE_1M_CONTEXT = '1'
  try {
    expect(modelSupports1M('claude-opus-4-7')).toBe(false)
  } finally {
    if (original === undefined) {
      delete process.env.OPENCLAUDE_DISABLE_1M_CONTEXT
    } else {
      process.env.OPENCLAUDE_DISABLE_1M_CONTEXT = original
    }
  }
})

// --- Session-scoped context window overrides ---

import {
  setSessionContextWindowOverride,
  getSessionContextWindowOverride,
  getSessionContextWindowOverrides,
} from '../context.ts'

test('setSessionContextWindowOverride sets and gets override', () => {
  const result = setSessionContextWindowOverride('gpt-4o', 256_000)
  expect(result.ok).toBe(true)
  if (result.ok) expect(result.normalizedModel).toBe('gpt-4o')
  expect(getSessionContextWindowOverride('gpt-4o')).toBe(256_000)
})

test('setSessionContextWindowOverride normalizes case and provider prefix', () => {
  setSessionContextWindowOverride('OpenAI/GPT-4o', 200_000)
  expect(getSessionContextWindowOverride('openai/gpt-4o')).toBe(200_000)
  expect(getSessionContextWindowOverride('OpenAI/GPT-4o')).toBe(200_000)
  expect(getSessionContextWindowOverride('gpt-4o')).toBe(200_000)
})

test('provider-qualified and unqualified model names map to the same canonical key', () => {
  setSessionContextWindowOverride('zai-org/glm-5.2', 256_000)
  expect(getSessionContextWindowOverride('zai-org/glm-5.2')).toBe(256_000)
  expect(getSessionContextWindowOverride('glm-5.2')).toBe(256_000)

  setSessionContextWindowOverride('glm-5.2', 128_000)
  expect(getSessionContextWindowOverride('zai-org/glm-5.2')).toBe(128_000)
  expect(getSessionContextWindowOverride('glm-5.2')).toBe(128_000)
})

test('mixed-order setting and clearing qualified/unqualified aliases', () => {
  // Path 1: Set qualified, then set unqualified, then clear unqualified
  setSessionContextWindowOverride('openai/gpt-4o', 256_000)
  expect(getSessionContextWindowOverride('openai/gpt-4o')).toBe(256_000)
  expect(getSessionContextWindowOverride('gpt-4o')).toBe(256_000)

  setSessionContextWindowOverride('gpt-4o', 128_000)
  expect(getSessionContextWindowOverride('openai/gpt-4o')).toBe(128_000)
  expect(getSessionContextWindowOverride('gpt-4o')).toBe(128_000)

  clearSessionContextWindowOverride('gpt-4o')
  expect(getSessionContextWindowOverride('openai/gpt-4o')).toBeUndefined()
  expect(getSessionContextWindowOverride('gpt-4o')).toBeUndefined()

  // Path 2: Set unqualified, then set qualified, then clear qualified
  setSessionContextWindowOverride('gpt-4o', 200_000)
  expect(getSessionContextWindowOverride('gpt-4o')).toBe(200_000)
  expect(getSessionContextWindowOverride('openai/gpt-4o')).toBe(200_000)

  setSessionContextWindowOverride('openai/gpt-4o', 300_000)
  expect(getSessionContextWindowOverride('gpt-4o')).toBe(300_000)
  expect(getSessionContextWindowOverride('openai/gpt-4o')).toBe(300_000)

  clearSessionContextWindowOverride('openai/gpt-4o')
  expect(getSessionContextWindowOverride('gpt-4o')).toBeUndefined()
  expect(getSessionContextWindowOverride('openai/gpt-4o')).toBeUndefined()
})

test('writing openai/gpt-4o is readable via gpt-4o', () => {
  setSessionContextWindowOverride('openai/gpt-4o', 256_000)
  expect(getSessionContextWindowOverride('gpt-4o')).toBe(256_000)
  expect(getSessionContextWindowOverride('openai/gpt-4o')).toBe(256_000)
})

test('setSessionContextWindowOverride rejects below minimum', () => {
  const result = setSessionContextWindowOverride('gpt-4o', 10_000)
  expect(result.ok).toBe(false)
  if (!result.ok) expect(result.error).toContain('at least')
  expect(getSessionContextWindowOverride('gpt-4o')).toBeUndefined()
})

test('setSessionContextWindowOverride rejects non-integer values', () => {
  expect(setSessionContextWindowOverride('gpt-4o', NaN).ok).toBe(false)
  expect(setSessionContextWindowOverride('gpt-4o', Infinity).ok).toBe(false)
  expect(setSessionContextWindowOverride('gpt-4o', -1).ok).toBe(false)
  expect(setSessionContextWindowOverride('gpt-4o', 64_000.5).ok).toBe(false)
})

test('clearSessionContextWindowOverride clears specific model', () => {
  setSessionContextWindowOverride('gpt-4o', 256_000)
  setSessionContextWindowOverride('claude-sonnet-4', 200_000)
  clearSessionContextWindowOverride('gpt-4o')
  expect(getSessionContextWindowOverride('gpt-4o')).toBeUndefined()
  expect(getSessionContextWindowOverride('claude-sonnet-4')).toBe(200_000)
})

test('clearSessionContextWindowOverride clears stripped fallback when clearing qualified name', () => {
  setSessionContextWindowOverride('gpt-4o', 256_000)
  expect(getSessionContextWindowOverride('openai/gpt-4o')).toBe(256_000)
  clearSessionContextWindowOverride('openai/gpt-4o')
  expect(getSessionContextWindowOverride('gpt-4o')).toBeUndefined()
  expect(getSessionContextWindowOverride('openai/gpt-4o')).toBeUndefined()
})

test('clearSessionContextWindowOverride clears all when no model specified', () => {
  setSessionContextWindowOverride('gpt-4o', 256_000)
  setSessionContextWindowOverride('claude-sonnet-4', 200_000)
  clearSessionContextWindowOverride()
  expect(getSessionContextWindowOverrides().size).toBe(0)
})

test('getSessionContextWindowOverrides returns a copy', () => {
  setSessionContextWindowOverride('gpt-4o', 256_000)
  const copy = getSessionContextWindowOverrides()
  copy.delete('gpt-4o')
  expect(getSessionContextWindowOverride('gpt-4o')).toBe(256_000)
})

test('session override takes precedence over env override for OpenAI-compatible model', () => {
  process.env.OPENCLAUDE_USE_OPENAI = '1'
  process.env.OPENCLAUDE_OPENAI_CONTEXT_WINDOWS = JSON.stringify({ 'custom-model': 64_000 })
  expect(getContextWindowForModel('custom-model')).toBe(64_000)
  setSessionContextWindowOverride('custom-model', 256_000)
  expect(getContextWindowForModel('custom-model')).toBe(256_000)
  clearSessionContextWindowOverride()
  expect(getContextWindowForModel('custom-model')).toBe(64_000)
})

test('session override takes precedence over unknown model fallback', () => {
  process.env.OPENCLAUDE_USE_OPENAI = '1'
  setSessionContextWindowOverride('unknown-model', 200_000)
  expect(getContextWindowForModel('unknown-model')).toBe(200_000)
  clearSessionContextWindowOverride()
  expect(getContextWindowForModel('unknown-model')).toBe(128_000)
})

test('session override takes precedence over known model catalog metadata', () => {
  const defaultWindow = getContextWindowForModel('gpt-4o')
  setSessionContextWindowOverride('gpt-4o', 500_000)
  expect(getContextWindowForModel('gpt-4o')).toBe(500_000)
  clearSessionContextWindowOverride()
  expect(getContextWindowForModel('gpt-4o')).toBe(defaultWindow)
})

test('provider-qualified override maps to canonical key', () => {
  setSessionContextWindowOverride('zai-org/glm-5.2', 256_000)
  expect(getSessionContextWindowOverride('zai-org/glm-5.2')).toBe(256_000)
  expect(getSessionContextWindowOverride('glm-5.2')).toBe(256_000)
})

test('clearSessionContextWindowOverride resets state for session isolation', () => {
  setSessionContextWindowOverride('gpt-4o', 256_000)
  expect(getSessionContextWindowOverride('gpt-4o')).toBe(256_000)
  clearSessionContextWindowOverride()
  expect(getSessionContextWindowOverride('gpt-4o')).toBeUndefined()
  expect(getContextWindowForModel('gpt-4o')).not.toBe(256_000)
})
