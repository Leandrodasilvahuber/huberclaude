import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test'
import {
  acquireSharedMutationLock,
  releaseSharedMutationLock,
} from '../../test/sharedMutationLock.js'
import {
  ensureIntegrationsLoaded,
  getCatalogEntriesForRoute,
} from '../../integrations/index.js'

const nonce = `${Date.now()}-${Math.random()}`
const realThinking = {
  ...await import(`../thinking.js?real=${nonce}`),
} as typeof import('../thinking.js')

const originalEnv = { ...process.env }
const routingEnvKeys = [
  'ANTHROPIC_BASE_URL',
  'ANTHROPIC_DEFAULT_HAIKU_MODEL',
  'ANTHROPIC_DEFAULT_HAIKU_MODEL_SUPPORTED_CAPABILITIES',
  'ANTHROPIC_DEFAULT_OPUS_MODEL',
  'ANTHROPIC_DEFAULT_OPUS_MODEL_SUPPORTED_CAPABILITIES',
  'ANTHROPIC_DEFAULT_SONNET_MODEL',
  'ANTHROPIC_DEFAULT_SONNET_MODEL_SUPPORTED_CAPABILITIES',
  'OPENCLAUDE_ALWAYS_ENABLE_EFFORT',
  'OPENCLAUDE_EFFORT_LEVEL',
  'OPENCLAUDE_USE_BEDROCK',
  'OPENCLAUDE_USE_FOUNDRY',
  'OPENCLAUDE_USE_GEMINI',
  'OPENCLAUDE_USE_GITHUB',
  'OPENCLAUDE_USE_MISTRAL',
  'OPENCLAUDE_USE_OPENAI',
  'OPENCLAUDE_USE_VERTEX',
  'GEMINI_API_KEY',
  'MIMO_API_KEY',
  'MINIMAX_API_KEY',
  'NVIDIA_API_KEY',
  'NVIDIA_NIM',
  'OPENAI_API_BASE',
  'OPENAI_API_KEY',
  'OPENAI_BASE_URL',
  'OPENAI_MODEL',
  'XAI_API_KEY',
  'ZAI_API_KEY',
  'USER_TYPE',
] as const

async function importFreshEffortModule() {
  return import(`../effort.js?ts=${Date.now()}-${Math.random()}`)
}

function restoreProcessEnv(): void {
  for (const key of Object.keys(process.env)) {
    if (!Object.hasOwn(originalEnv, key)) delete process.env[key]
  }
  for (const [key, value] of Object.entries(originalEnv)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
}

beforeEach(async () => {
  await acquireSharedMutationLock('utils/effort.test.ts')
  for (const key of routingEnvKeys) {
    delete process.env[key]
  }
})

afterEach(() => {
  try {
    mock.restore()
    mock.module('../thinking.js', () => realThinking)
    restoreProcessEnv()
  } finally {
    releaseSharedMutationLock()
  }
})

describe('OPENCLAUDE_ALWAYS_ENABLE_EFFORT precedence', () => {
  test('keeps API-rejecting Claude models excluded across every public effort predicate', async () => {
    process.env.OPENCLAUDE_ALWAYS_ENABLE_EFFORT = '1'

    const {
      modelSupportsEffort,
      modelSupportsShimReasoningEffort,
      modelSupportsWireEffort,
      resolveAppliedEffort,
      resolveModelReasoningControl,
    } = await importFreshEffortModule()
    const context = {
      apiProvider: 'firstParty' as const,
      routeId: 'anthropic',
      useRuntimeFallback: false,
    }
    const rejectedModels = [
      'claude-3-7-sonnet-20250219',
      'claude-3-5-haiku-20241022',
      'claude-sonnet-4-20250514',
      'claude-sonnet-4-5-20250929',
      'claude-opus-4-20250514',
      'claude-opus-4-1-20250805',
      'claude-haiku-4-5-20251001',
    ]

    for (const model of rejectedModels) {
      expect(resolveModelReasoningControl(model, context)).toMatchObject({
        supportsReasoning: false,
        controllable: false,
        source: 'none',
      })
      expect(modelSupportsEffort(model, context)).toBe(false)
      expect(
        modelSupportsShimReasoningEffort(
          model,
          undefined,
          undefined,
          context,
        ),
      ).toBe(false)
      expect(modelSupportsWireEffort(model, context)).toBe(false)
      expect(resolveAppliedEffort(model, 'medium', context)).toBeUndefined()
    }
  })

  test('only force-enables unresolved custom models beyond their provider fallback', async () => {
    const {
      modelSupportsEffort,
      modelSupportsShimReasoningEffort,
      modelSupportsWireEffort,
      resolveAppliedEffort,
    } = await importFreshEffortModule()
    const model = 'gateway-custom-model'
    const context = {
      apiProvider: 'openai' as const,
      routeId: 'custom',
      useRuntimeFallback: false,
    }
    const support = () => [
      modelSupportsEffort(model, context),
      modelSupportsShimReasoningEffort(
        model,
        undefined,
        undefined,
        context,
      ),
      modelSupportsWireEffort(model, context),
    ]

    delete process.env.OPENCLAUDE_ALWAYS_ENABLE_EFFORT
    expect(support()).toEqual([false, false, false])
    expect(resolveAppliedEffort(model, 'medium', context)).toBeUndefined()

    process.env.OPENCLAUDE_ALWAYS_ENABLE_EFFORT = '1'
    expect(support()).toEqual([true, true, true])
    expect(resolveAppliedEffort(model, 'medium', context)).toBe('medium')
  })

  test('uses the scoped routing environment for force enable', async () => {
    const { modelSupportsEffort, resolveAppliedEffort } =
      await importFreshEffortModule()
    const model = 'gateway-custom-model'
    const context = {
      apiProvider: 'openai' as const,
      routeId: 'custom',
      useRuntimeFallback: false,
      processEnv: {
        OPENCLAUDE_ALWAYS_ENABLE_EFFORT: '1',
      } as NodeJS.ProcessEnv,
    }

    delete process.env.OPENCLAUDE_ALWAYS_ENABLE_EFFORT
    expect(modelSupportsEffort(model, context)).toBe(true)
    expect(resolveAppliedEffort(model, 'medium', context)).toBe('medium')

    process.env.OPENCLAUDE_ALWAYS_ENABLE_EFFORT = '1'
    context.processEnv = {}
    expect(modelSupportsEffort(model, context)).toBe(false)
    expect(resolveAppliedEffort(model, 'medium', context)).toBeUndefined()
  })

  test('uses the scoped environment for compatibility and catalog route fallbacks', async () => {
    const { resolveModelReasoningControl } = await importFreshEffortModule()
    const scopedOpenAIEnv = {
      OPENCLAUDE_USE_OPENAI: '1',
      OPENAI_API_KEY: 'scoped-key',
      OPENAI_BASE_URL: 'https://api.openai.com/v1',
    } as NodeJS.ProcessEnv
    const context = {
      apiProvider: 'openai' as const,
      processEnv: scopedOpenAIEnv,
    }
    const noControl = {
      supportsReasoning: false,
      controllable: false,
      source: 'none',
    }

    process.env.LONGCAT_API_KEY = 'ambient-key'
    expect(resolveModelReasoningControl('gateway-custom-model', context)).toMatchObject(
      noControl,
    )

    delete process.env.LONGCAT_API_KEY
    process.env.ZAI_API_KEY = 'ambient-key'
    expect(
      resolveModelReasoningControl('glm-5.2', {
        ...context,
        openaiShimConfig: {},
      }),
    ).toMatchObject(noControl)

    delete process.env.ZAI_API_KEY
    process.env.XAI_API_KEY = 'ambient-key'
    expect(resolveModelReasoningControl('grok-4.6', context)).toMatchObject(
      noControl,
    )

    delete process.env.XAI_API_KEY
    process.env.OPENAI_BASE_URL = 'https://api.openai.com/v1'
    expect(
      resolveModelReasoningControl('gpt-5.6', {
        apiProvider: 'openai',
        processEnv: {
          OPENCLAUDE_USE_OPENAI: '1',
          OPENAI_API_KEY: 'scoped-key',
          OPENAI_API_BASE: 'https://gateway.example.test/v1',
        },
        supportsCodexReasoningEffort: false,
      }),
    ).toMatchObject(noControl)
  })

  test('ambient custom-route predicates do not advertise native transport effort', async () => {
    delete process.env.OPENCLAUDE_USE_GEMINI
    delete process.env.GEMINI_API_KEY
    process.env.OPENCLAUDE_USE_OPENAI = '1'
    process.env.OPENAI_API_KEY = 'test-key'
    process.env.OPENAI_BASE_URL = 'https://gateway.example.test/v1'
    process.env.OPENAI_MODEL = 'claude-opus-4-5'

    const { modelSupportsEffort, resolveAppliedEffort } =
      await importFreshEffortModule()

    for (const model of ['claude-opus-4-5', 'gemini-3-pro']) {
      expect(modelSupportsEffort(model)).toBe(false)
      expect(resolveAppliedEffort(model, 'medium')).toBeUndefined()
    }
    expect(modelSupportsEffort('gpt-5.4')).toBe(true)
    expect(resolveAppliedEffort('gpt-5.4', 'medium')).toBe('medium')
  })
})
