import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, it, expect, spyOn, test } from 'bun:test'
import {
  acquireSharedMutationLock,
  releaseSharedMutationLock,
} from '../../test/sharedMutationLock'
import {
  resolveModelRuntimeLimits,
  resolveModelRuntimeLimitsWithSource,
  resolveOpenAIShimRuntimeContext,
} from '../runtimeMetadata'
import { clearDiscoveryCache, setCachedModels } from '../discoveryCache'
import {
  getClaudeConfigHomeDirOverrideForTesting,
  setClaudeConfigHomeDirForTesting,
} from '../../utils/envUtils.js'
import {
  getDiscoveryCacheKey,
  getRouteDiscoveryHeaders,
} from '../discoveryService'
import { resolveActiveRouteIdFromEnv } from '../routeMetadata.js'

// The discovery cache resolves its path through getClaudeConfigHomeDir(), which
// deliberately ignores CLAUDE_CONFIG_DIR (HuberClaude config is independent of
// Claude Code config). Use the explicit test override so these fixtures land in
// the temp dir instead of the developer's real ~/.openclaude.
async function withTempConfigDir<T>(fn: () => Promise<T>): Promise<T> {
  await acquireSharedMutationLock('integrations/runtimeMetadata.test.ts')
  const previousOverride = getClaudeConfigHomeDirOverrideForTesting()
  let tempDir: string | null = null
  try {
    tempDir = mkdtempSync(join(tmpdir(), 'openclaude-runtime-metadata-test-'))
    setClaudeConfigHomeDirForTesting(tempDir)
    return await fn()
  } finally {
    try {
      // Drops the module-level sync snapshot so a later suite cannot read this
      // suite's fixture back out of memory after the temp dir is gone.
      await clearDiscoveryCache()
      setClaudeConfigHomeDirForTesting(previousOverride)
      if (tempDir) {
        rmSync(tempDir, { recursive: true, force: true })
      }
    } finally {
      releaseSharedMutationLock()
    }
  }
}

describe('resolveModelRuntimeLimits', () => {
  it('does not apply Coding Plan Flash limits on the same-host general Z.AI endpoint', () => {
    const processEnv = {
      OPENCLAUDE_USE_OPENAI: '1',
      OPENAI_BASE_URL: 'https://api.z.ai/api/paas/v4',
    }

    expect(resolveActiveRouteIdFromEnv(processEnv)).toBe('custom')
    expect(resolveModelRuntimeLimits({
      model: 'glm-5.3-flash',
      processEnv,
    })).toEqual({
      contextWindow: undefined,
      maxOutputTokens: undefined,
    })
  })

  it('lets an exact env override beat a wrong discovery-cache context window', async () => {
    await withTempConfigDir(async () => {
      const baseUrl = 'http://localhost:20128/v1'
      await setCachedModels(
        getDiscoveryCacheKey('custom', {
          baseUrl,
        }),
        {
          models: [
            {
              id: 'my-codex-combo',
              apiName: 'my-codex-combo',
              label: 'my-codex-combo',
              contextWindow: 128_000,
            },
          ],
        },
      )

      expect(
        resolveModelRuntimeLimits({
          model: 'my-codex-combo',
          processEnv: {
            OPENCLAUDE_USE_OPENAI: '1',
            OPENAI_BASE_URL: baseUrl,
            OPENCLAUDE_OPENAI_CONTEXT_WINDOWS: JSON.stringify({
              'my-codex-combo': 1_000_000,
            }),
          },
        }).contextWindow,
      ).toBe(1_000_000)
    })
  })

  it('lets env prefix overrides beat discovery for both context and max-output limits', async () => {
    // CodeRabbit on #2082: exact-key and settings.modelLimits vs discovery are
    // covered, but not OPENCLAUDE_OPENAI_* prefix keys. A prefix pin is the
    // documented way to cover a family of gateway model ids without listing
    // each one, and must sit above the discovery cache for both limits.
    await withTempConfigDir(async () => {
      const baseUrl = 'http://localhost:20128/v1'
      await setCachedModels(
        getDiscoveryCacheKey('custom', {
          baseUrl,
        }),
        {
          models: [
            {
              id: 'my-codex-combo-v2',
              apiName: 'my-codex-combo-v2',
              label: 'my-codex-combo-v2',
              contextWindow: 128_000,
              maxOutputTokens: 8_192,
            },
          ],
        },
      )

      expect(
        resolveModelRuntimeLimits({
          model: 'my-codex-combo-v2',
          processEnv: {
            OPENCLAUDE_USE_OPENAI: '1',
            OPENAI_BASE_URL: baseUrl,
            OPENCLAUDE_OPENAI_CONTEXT_WINDOWS: JSON.stringify({
              'my-codex-combo': 1_000_000,
            }),
            OPENCLAUDE_OPENAI_MAX_OUTPUT_TOKENS: JSON.stringify({
              'my-codex-combo': 32_768,
            }),
          },
        }),
      ).toEqual({ contextWindow: 1_000_000, maxOutputTokens: 32_768 })
    })
  })
})

describe('LLMTR runtime attribution', () => {
  it('keeps query-bearing endpoints on the generic custom transport', () => {
    const result = resolveOpenAIShimRuntimeContext({
      baseUrl: 'https://llmtr.com/v1?tenant=proxy',
      model: 'proxy-model',
      processEnv: {
        OPENCLAUDE_USE_OPENAI: '1',
        OPENAI_API_FORMAT: 'responses',
      },
    })

    expect(result.routeId).not.toBe('llmtr')
    expect(result.openaiShimConfig.requiredApiFormat).toBeUndefined()
    expect(result.openaiShimConfig.maxTokensField).toBeUndefined()
  })
})

describe('resolveModelRuntimeLimits - NVIDIA NIM GLM-5.2 serving cap (#2126)', () => {
  const nimEnv = {
    OPENCLAUDE_USE_OPENAI: '1',
    NVIDIA_NIM: '1',
    OPENAI_BASE_URL: 'https://integrate.api.nvidia.com/v1',
  }

  it('lets an exact env override raise the NIM catalog cap', () => {
    expect(
      resolveModelRuntimeLimits({
        model: 'z-ai/glm-5.2',
        processEnv: {
          ...nimEnv,
          OPENCLAUDE_OPENAI_CONTEXT_WINDOWS: JSON.stringify({
            'z-ai/glm-5.2': 1_000_000,
          }),
        },
      }).contextWindow,
    ).toBe(1_000_000)
  })
})

describe('resolveOpenAIShimRuntimeContext - provider override route preference', () => {
  it('does not inherit ambient route config when the preferred base URL is unrecognized', () => {
    const result = resolveOpenAIShimRuntimeContext({
      model: 'gpt-4o',
      baseUrl: 'https://custom.example.test/v1',
      preferBaseUrlRoute: true,
      processEnv: {
        OPENCLAUDE_USE_OPENAI: '1',
        OPENAI_BASE_URL: 'https://api.groq.com/openai/v1',
      },
    })

    expect(result.routeId).toBeNull()
    expect(result.descriptor).toBeNull()
    expect(result.catalogEntry).toBeNull()
    expect(result.openaiShimConfig.removeBodyFields).toBeUndefined()
    expect(result.openaiShimConfig.thinkingRequestFormat).toBeUndefined()
  })

})

describe('resolveOpenAIShimRuntimeContext - segment-boundary heuristic', () => {
  describe('DeepSeek models', () => {
    it('should NOT infer preserveReasoningContent for custom aliases (false-positive case)', () => {
      // my-deepseek-rag is a custom alias, NOT a provider path
      // Should NOT trigger the DeepSeek detection
      const result = resolveOpenAIShimRuntimeContext({
        processEnv: {},
        model: 'my-deepseek-rag',
      })
      // Custom aliases should NOT get preserveReasoningContent
      expect(result.openaiShimConfig.preserveReasoningContent).toBeUndefined()
    })

    it('should infer preserveReasoningContent for openrouter/deepseek/... paths (true-positive case)', () => {
      // openrouter/deepseek/deepseek-chat is a provider path with segments
      // Should trigger the DeepSeek detection
      const result = resolveOpenAIShimRuntimeContext({
        processEnv: {},
        model: 'openrouter/deepseek/deepseek-chat',
      })
      expect(result.openaiShimConfig.preserveReasoningContent).toBe(true)
      expect(result.openaiShimConfig.reasoningContentFallback).toBe('')
    })

    it('should infer preserveReasoningContent for accounts/fireworks/... paths (true-positive case)', () => {
      // accounts/fireworks/models/deepseek-v3 is a provider path with multiple segments
      // Should trigger the DeepSeek detection
      const result = resolveOpenAIShimRuntimeContext({
        processEnv: {},
        model: 'accounts/fireworks/models/deepseek-v3',
      })
      expect(result.openaiShimConfig.preserveReasoningContent).toBe(true)
      expect(result.openaiShimConfig.reasoningContentFallback).toBe('')
    })

    it('should infer preserveReasoningContent for deepseek-chat directly (standard case)', () => {
      const result = resolveOpenAIShimRuntimeContext({
        processEnv: {},
        model: 'deepseek-chat',
      })
      expect(result.openaiShimConfig.preserveReasoningContent).toBe(true)
    })

    it('should infer preserveReasoningContent for deepseek-coder (model name)', () => {
      const result = resolveOpenAIShimRuntimeContext({
        processEnv: {},
        model: 'deepseek-coder',
      })
      expect(result.openaiShimConfig.preserveReasoningContent).toBe(true)
    })
  })

  describe('Kimi/Moonshot models', () => {
    it('should NOT infer preserveReasoningContent for custom kimi aliases', () => {
      // Custom alias should not trigger
      const result = resolveOpenAIShimRuntimeContext({
        processEnv: {},
        model: 'my-kimi-assistant',
      })
      expect(result.openaiShimConfig.preserveReasoningContent).toBeUndefined()
    })

    it('should infer preserveReasoningContent for moonshot AI paths', () => {
      const result = resolveOpenAIShimRuntimeContext({
        processEnv: {},
        model: 'openrouter/moonshotai/moonshot-v1-8k',
      })
      expect(result.openaiShimConfig.preserveReasoningContent).toBe(true)
    })

    it('should infer preserveReasoningContent for direct moonshot model names', () => {
      const result = resolveOpenAIShimRuntimeContext({
        processEnv: {},
        model: 'moonshot-v1-8k',
      })
      expect(result.openaiShimConfig.preserveReasoningContent).toBe(true)
    })
  })

  describe('GLM models', () => {
    it('should NOT infer Z.A.I overrides for custom glm aliases', () => {
      for (const model of ['my-glm-assistant', 'glm-assistant', 'glm-router']) {
        const result = resolveOpenAIShimRuntimeContext({
          processEnv: {},
          model,
        })
        expect(result.openaiShimConfig.preserveReasoningContent).toBeUndefined()
        expect(result.openaiShimConfig.thinkingRequestFormat).toBeUndefined()
        expect(result.openaiShimConfig.requireReasoningContentOnAssistantMessages).toBeUndefined()
        expect(result.openaiShimConfig.reasoningContentFallback).toBeUndefined()
        expect(result.openaiShimConfig.maxTokensField).toBeUndefined()
        expect(result.openaiShimConfig.removeBodyFields).toBeUndefined()
      }
    })

    it('should infer full GLM config for GLM paths', () => {
      const result = resolveOpenAIShimRuntimeContext({
        processEnv: {},
        model: 'openrouter/zhipu/glm-5.2',
      })
      expect(result.openaiShimConfig.preserveReasoningContent).toBe(true)
      expect(result.openaiShimConfig.thinkingRequestFormat).toBe('zai-compatible')
      expect(result.openaiShimConfig.requireReasoningContentOnAssistantMessages).toBe(true)
      expect(result.openaiShimConfig.reasoningContentFallback).toBe('')
      expect(result.openaiShimConfig.maxTokensField).toBe('max_tokens')
      expect(result.openaiShimConfig.removeBodyFields).toEqual(['store'])
    })

    it('should infer full GLM config for direct glm model names', () => {
      const result = resolveOpenAIShimRuntimeContext({
        processEnv: {},
        model: 'glm-5.2',
      })
      expect(result.openaiShimConfig.preserveReasoningContent).toBe(true)
      expect(result.openaiShimConfig.thinkingRequestFormat).toBe('zai-compatible')
      expect(result.openaiShimConfig.requireReasoningContentOnAssistantMessages).toBe(true)
      expect(result.openaiShimConfig.reasoningContentFallback).toBe('')
      expect(result.openaiShimConfig.maxTokensField).toBe('max_tokens')
      expect(result.openaiShimConfig.removeBodyFields).toEqual(['store'])
    })
  })

  describe('Non-matching models', () => {
    it('should return undefined for gpt-4o (negative case)', () => {
      const result = resolveOpenAIShimRuntimeContext({
        processEnv: {},
        model: 'gpt-4o',
      })
      expect(result.openaiShimConfig.preserveReasoningContent).toBeUndefined()
    })

    it('should return undefined for claude models (negative case)', () => {
      const result = resolveOpenAIShimRuntimeContext({
        processEnv: {},
        model: 'claude-sonnet-4-20250514',
      })
      expect(result.openaiShimConfig.preserveReasoningContent).toBeUndefined()
    })
  })
})
