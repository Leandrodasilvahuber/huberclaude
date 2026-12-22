import { afterEach, describe, expect, mock, test } from 'bun:test'
import {
  isToolSearchEnabled,
  modelSupportsToolReference,
  resolveToolSearchMode,
} from '../toolSearch.js'
import { TaskCreateTool } from '../../tools/TaskCreateTool/TaskCreateTool.js'
import { ToolSearchTool } from '../../tools/ToolSearchTool/ToolSearchTool.js'

const realGrowthbook = {
  ...await import(`../../services/analytics/growthbook.js?real=${Date.now()}-${Math.random()}`),
}

afterEach(() => {
  mock.restore()
  mock.module('../../services/analytics/growthbook.js', () => realGrowthbook)
})

describe('resolveToolSearchMode', () => {
  test('defaults to tst when nothing is configured', () => {
    expect(resolveToolSearchMode({})).toBe('tst')
    expect(resolveToolSearchMode({})).toBe('tst')
  })

  test('kill switch does not disable tool search on converted-wire providers', () => {
    // The OpenAI shims and the Gemini Vertex client convert every message and
    // tool definition client-side — no Anthropic beta shape reaches the wire,
    // so the beta kill switch has nothing to protect there.
    const env = { OPENCLAUDE_DISABLE_EXPERIMENTAL_BETAS: 'true' }
    expect(resolveToolSearchMode(env)).toBe('tst')
    expect(resolveToolSearchMode(env)).toBe('tst')
    expect(resolveToolSearchMode(env)).toBe('tst')
    expect(resolveToolSearchMode(env)).toBe('tst')
    expect(resolveToolSearchMode(env)).toBe('tst')
  })

  test('explicit ENABLE_TOOL_SEARCH=false still disables everywhere', () => {
    const env = { ENABLE_TOOL_SEARCH: 'false' }
    expect(resolveToolSearchMode(env)).toBe('standard')
    expect(resolveToolSearchMode(env)).toBe('standard')
  })
})

describe('modelSupportsToolReference', () => {
  test('keeps Tencent HY3 on the inline tool-schema path', () => {
    expect(modelSupportsToolReference('tencent/hy3')).toBe(false)
    expect(modelSupportsToolReference('tencent/hy3?reasoning=high')).toBe(false)
    expect(modelSupportsToolReference('other/hy3-documentation')).toBe(true)
  })

  test('does not defer TaskCreate for Tencent HY3', async () => {
    expect(
      await isToolSearchEnabled(
        'tencent/hy3',
        [ToolSearchTool, TaskCreateTool],
        async () => undefined as never,
        [],
      ),
    ).toBe(false)
  })

  test('keeps built-in HY3 compatibility when feature flags add exceptions', async () => {
    mock.module('../../services/analytics/growthbook.js', () => ({
      getFeatureValue_CACHED_MAY_BE_STALE: () => ['haiku'],
    }))
    const freshToolSearch = await import(
      `../toolSearch.ts?feature-flags-${Date.now()}`
    )

    expect(freshToolSearch.modelSupportsToolReference('tencent/hy3')).toBe(false)
  })
})
