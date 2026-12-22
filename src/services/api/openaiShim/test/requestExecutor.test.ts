import type Anthropic from '@anthropic-ai/sdk'
import { APIError } from '@anthropic-ai/sdk'
import { snapshotEnv } from '../../../../test/envSnapshot.js'
import { CannotRetryError, withRetry } from '../../withRetry.js'
import { afterEach, beforeEach, expect, jest, mock, test } from 'bun:test'
import { acquireSharedMutationLock, releaseSharedMutationLock } from '../../../../test/sharedMutationLock.js'
import { asMockFetch } from '../../../../test/typedMocks.js'
import { _clearRegistryForTesting, ensureIntegrationsLoaded, registerGateway } from '../../../../integrations/index.ts'
import {
  categorizeRetryableAPIError,
  getAssistantMessageFromError,
} from '../../errors.ts'
import { createOpenAIShimClient } from '../../openaiShim.ts'
import { formatRetryAfterHint, sleepMs } from '../requestExecutor.js'

type FetchType = typeof globalThis.fetch

const originalEnv = {
  OPENAI_BASE_URL: process.env.OPENAI_BASE_URL,
  OPENAI_API_BASE: process.env.OPENAI_API_BASE,
  OPENAI_API_KEY: process.env.OPENAI_API_KEY,
  OPENAI_API_KEYS: process.env.OPENAI_API_KEYS,
  LLMTR_API_KEY: process.env.LLMTR_API_KEY,
  API_ROUTE_API_KEY: process.env.API_ROUTE_API_KEY,
  CMD_API_KEY: process.env.CMD_API_KEY,
  COMMANDCODE_API_KEY: process.env.COMMANDCODE_API_KEY,
  COMMAND_CODE_API_KEY: process.env.COMMAND_CODE_API_KEY,
  OPENAI_MODEL: process.env.OPENAI_MODEL,
  OPENAI_API_FORMAT: process.env.OPENAI_API_FORMAT,
  OPENAI_AZURE_STYLE: process.env.OPENAI_AZURE_STYLE,
  OPENAI_AUTH_HEADER: process.env.OPENAI_AUTH_HEADER,
  OPENAI_AUTH_SCHEME: process.env.OPENAI_AUTH_SCHEME,
  OPENAI_AUTH_HEADER_VALUE: process.env.OPENAI_AUTH_HEADER_VALUE,
  OPENCLAUDE_USE_GITHUB: process.env.OPENCLAUDE_USE_GITHUB,
  GITHUB_COPILOT_KEY: process.env.GITHUB_COPILOT_KEY,
  GITHUB_ENTERPRISE_URL: process.env.GITHUB_ENTERPRISE_URL,
  GITHUB_TOKEN: process.env.GITHUB_TOKEN,
  GH_TOKEN: process.env.GH_TOKEN,
  OPENCLAUDE_USE_OPENAI: process.env.OPENCLAUDE_USE_OPENAI,
  OPENCLAUDE_USE_GEMINI: process.env.OPENCLAUDE_USE_GEMINI,
  GEMINI_API_KEY: process.env.GEMINI_API_KEY,
  GOOGLE_API_KEY: process.env.GOOGLE_API_KEY,
  GEMINI_ACCESS_TOKEN: process.env.GEMINI_ACCESS_TOKEN,
  GEMINI_AUTH_MODE: process.env.GEMINI_AUTH_MODE,
  GEMINI_BASE_URL: process.env.GEMINI_BASE_URL,
  GEMINI_MODEL: process.env.GEMINI_MODEL,
  GOOGLE_CLOUD_PROJECT: process.env.GOOGLE_CLOUD_PROJECT,
  ANTHROPIC_CUSTOM_HEADERS: process.env.ANTHROPIC_CUSTOM_HEADERS,
  NVIDIA_API_KEY: process.env.NVIDIA_API_KEY,
  NVIDIA_NIM: process.env.NVIDIA_NIM,
  MINIMAX_API_KEY: process.env.MINIMAX_API_KEY,
  BNKR_API_KEY: process.env.BNKR_API_KEY,
  BANKR_BASE_URL: process.env.BANKR_BASE_URL,
  BANKR_MODEL: process.env.BANKR_MODEL,
  OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY,
  DEEPSEEK_API_KEY: process.env.DEEPSEEK_API_KEY,
  MIMO_API_KEY: process.env.MIMO_API_KEY,
  CONCENTRATE_API_KEY: process.env.CONCENTRATE_API_KEY,
  CONCENTRATE_BASE_URL: process.env.CONCENTRATE_BASE_URL,
  CONCENTRATE_MODEL: process.env.CONCENTRATE_MODEL,
  OPENGATEWAY_API_KEY: process.env.OPENGATEWAY_API_KEY,
  OPENGATEWAY_BASE_URL: process.env.OPENGATEWAY_BASE_URL,
  OPENCODE_API_KEY: process.env.OPENCODE_API_KEY,
  OPENCLAUDE_PROVIDER_PROFILE_ENV_APPLIED: process.env.OPENCLAUDE_PROVIDER_PROFILE_ENV_APPLIED,
  OPENCLAUDE_PROVIDER_PROFILE_ENV_APPLIED_ID: process.env.OPENCLAUDE_PROVIDER_PROFILE_ENV_APPLIED_ID,
  OPENCLAUDE_STREAM_IDLE_TIMEOUT_MS: process.env.OPENCLAUDE_STREAM_IDLE_TIMEOUT_MS,
}

const originalFetch = globalThis.fetch

function restoreEnv(key: string, value: string | undefined): void {
  if (value === undefined) {
    delete process.env[key]
  } else {
    process.env[key] = value
  }
}

type OpenAIShimClient = {
  beta: {
    messages: {
      create: (
        params: Record<string, unknown>,
        options?: Record<string, unknown>,
      ) => Promise<unknown> & {
        withResponse: () => Promise<{ data: AsyncIterable<Record<string, unknown>> }>
      }
    }
  }
}

function makeSseResponse(lines: string[]): Response {
  const encoder = new TextEncoder()
  return new Response(
    new ReadableStream({
      start(controller) {
        for (const line of lines) {
          controller.enqueue(encoder.encode(line))
        }
        controller.close()
      },
    }),
    {
      headers: {
        'Content-Type': 'text/event-stream',
      },
    },
  )
}

function makeStreamChunks(chunks: unknown[]): string[] {
  return [
    ...chunks.map(chunk => `data: ${JSON.stringify(chunk)}\n\n`),
    'data: [DONE]\n\n',
  ]
}

function importFreshOpenAIShim(
  cacheKey: string,
): Promise<typeof import('../../openaiShim.ts')> {
  return import(`../../openaiShim.ts?${cacheKey}`)
}

function makeChatCompletionResponse(model: string): Response {
  return new Response(
    JSON.stringify({
      id: 'chatcmpl-test',
      model,
      choices: [
        {
          message: {
            role: 'assistant',
            content: 'ok',
          },
          finish_reason: 'stop',
        },
      ],
    }),
    {
      headers: {
        'Content-Type': 'application/json',
      },
    },
  )
}

async function captureChatCompletionRequest(
  model = 'mimo-v2.5-pro',
  defaultHeaders: Record<string, string> = {},
): Promise<{
  authorization: string | null
  headers: Record<string, string>
  url: string | null
}> {
  let authorization: string | null = null
  let headers: Record<string, string> = {}
  let url: string | null = null

  globalThis.fetch = (async (input, init) => {
    url = String(input)
    headers = (init?.headers as Record<string, string> | undefined) ?? {}
    authorization = headers.Authorization ?? headers.authorization ?? null

    return makeChatCompletionResponse(model)
  }) as unknown as FetchType

  const client = createOpenAIShimClient({ defaultHeaders }) as OpenAIShimClient

  await client.beta.messages.create({
    model,
    messages: [{ role: 'user', content: 'hello' }],
    max_tokens: 32,
    stream: false,
  })

  return { authorization, headers, url }
}

beforeEach(async () => {
  await acquireSharedMutationLock('openaiShim.test.ts')
  process.env.OPENAI_BASE_URL = 'http://example.test/v1'
  delete process.env.OPENAI_API_BASE
  process.env.OPENAI_API_KEY = 'test-key'
  delete process.env.OPENAI_API_KEYS
  delete process.env.LLMTR_API_KEY
  delete process.env.API_ROUTE_API_KEY
  delete process.env.CMD_API_KEY
  delete process.env.COMMANDCODE_API_KEY
  delete process.env.COMMAND_CODE_API_KEY
  delete process.env.OPENAI_MODEL
  delete process.env.OPENAI_API_FORMAT
  delete process.env.OPENAI_AZURE_STYLE
  delete process.env.OPENAI_AUTH_HEADER
  delete process.env.OPENAI_AUTH_SCHEME
  delete process.env.OPENAI_AUTH_HEADER_VALUE
  delete process.env.OPENCLAUDE_USE_GITHUB
  delete process.env.GITHUB_COPILOT_KEY
  delete process.env.GITHUB_ENTERPRISE_URL
  delete process.env.GITHUB_TOKEN
  delete process.env.GH_TOKEN
  delete process.env.OPENCLAUDE_USE_OPENAI
  delete process.env.OPENCLAUDE_USE_GEMINI
  delete process.env.GEMINI_API_KEY
  delete process.env.GOOGLE_API_KEY
  delete process.env.GEMINI_ACCESS_TOKEN
  delete process.env.GEMINI_AUTH_MODE
  delete process.env.GEMINI_BASE_URL
  delete process.env.GEMINI_MODEL
  delete process.env.GOOGLE_CLOUD_PROJECT
  delete process.env.ANTHROPIC_CUSTOM_HEADERS
  delete process.env.NVIDIA_API_KEY
  delete process.env.NVIDIA_NIM
  delete process.env.MINIMAX_API_KEY
  delete process.env.BNKR_API_KEY
  delete process.env.BANKR_BASE_URL
  delete process.env.BANKR_MODEL
  delete process.env.OPENROUTER_API_KEY
  delete process.env.DEEPSEEK_API_KEY
  delete process.env.MIMO_API_KEY
  delete process.env.CONCENTRATE_API_KEY
  delete process.env.CONCENTRATE_BASE_URL
  delete process.env.CONCENTRATE_MODEL
  delete process.env.OPENGATEWAY_API_KEY
  delete process.env.OPENGATEWAY_BASE_URL
  delete process.env.OPENCODE_API_KEY
  delete process.env.OPENCLAUDE_PROVIDER_PROFILE_ENV_APPLIED
  delete process.env.OPENCLAUDE_PROVIDER_PROFILE_ENV_APPLIED_ID
  delete process.env.OPENCLAUDE_STREAM_IDLE_TIMEOUT_MS
})

afterEach(() => {
  try {
    mock.restore()
    jest.useRealTimers()
    restoreEnv('OPENAI_BASE_URL', originalEnv.OPENAI_BASE_URL)
    restoreEnv('OPENAI_API_BASE', originalEnv.OPENAI_API_BASE)
    restoreEnv('OPENAI_API_KEY', originalEnv.OPENAI_API_KEY)
    restoreEnv('OPENAI_API_KEYS', originalEnv.OPENAI_API_KEYS)
    restoreEnv('LLMTR_API_KEY', originalEnv.LLMTR_API_KEY)
    restoreEnv('API_ROUTE_API_KEY', originalEnv.API_ROUTE_API_KEY)
    restoreEnv('CMD_API_KEY', originalEnv.CMD_API_KEY)
    restoreEnv('COMMANDCODE_API_KEY', originalEnv.COMMANDCODE_API_KEY)
    restoreEnv('COMMAND_CODE_API_KEY', originalEnv.COMMAND_CODE_API_KEY)
    restoreEnv('OPENAI_MODEL', originalEnv.OPENAI_MODEL)
    restoreEnv('OPENAI_API_FORMAT', originalEnv.OPENAI_API_FORMAT)
    restoreEnv('OPENAI_AZURE_STYLE', originalEnv.OPENAI_AZURE_STYLE)
    restoreEnv('OPENAI_AUTH_HEADER', originalEnv.OPENAI_AUTH_HEADER)
    restoreEnv('OPENAI_AUTH_SCHEME', originalEnv.OPENAI_AUTH_SCHEME)
    restoreEnv('OPENAI_AUTH_HEADER_VALUE', originalEnv.OPENAI_AUTH_HEADER_VALUE)
    restoreEnv('OPENCLAUDE_USE_GITHUB', originalEnv.OPENCLAUDE_USE_GITHUB)
    restoreEnv('GITHUB_COPILOT_KEY', originalEnv.GITHUB_COPILOT_KEY)
    restoreEnv('GITHUB_ENTERPRISE_URL', originalEnv.GITHUB_ENTERPRISE_URL)
    restoreEnv('GITHUB_TOKEN', originalEnv.GITHUB_TOKEN)
    restoreEnv('GH_TOKEN', originalEnv.GH_TOKEN)
    restoreEnv('OPENCLAUDE_USE_OPENAI', originalEnv.OPENCLAUDE_USE_OPENAI)
    restoreEnv('OPENCLAUDE_USE_GEMINI', originalEnv.OPENCLAUDE_USE_GEMINI)
    restoreEnv('GEMINI_API_KEY', originalEnv.GEMINI_API_KEY)
    restoreEnv('GOOGLE_API_KEY', originalEnv.GOOGLE_API_KEY)
    restoreEnv('GEMINI_ACCESS_TOKEN', originalEnv.GEMINI_ACCESS_TOKEN)
    restoreEnv('GEMINI_AUTH_MODE', originalEnv.GEMINI_AUTH_MODE)
    restoreEnv('GEMINI_BASE_URL', originalEnv.GEMINI_BASE_URL)
    restoreEnv('GEMINI_MODEL', originalEnv.GEMINI_MODEL)
    restoreEnv('GOOGLE_CLOUD_PROJECT', originalEnv.GOOGLE_CLOUD_PROJECT)
    restoreEnv('ANTHROPIC_CUSTOM_HEADERS', originalEnv.ANTHROPIC_CUSTOM_HEADERS)
    restoreEnv('NVIDIA_API_KEY', originalEnv.NVIDIA_API_KEY)
    restoreEnv('NVIDIA_NIM', originalEnv.NVIDIA_NIM)
    restoreEnv('MINIMAX_API_KEY', originalEnv.MINIMAX_API_KEY)
    restoreEnv('BNKR_API_KEY', originalEnv.BNKR_API_KEY)
    restoreEnv('BANKR_BASE_URL', originalEnv.BANKR_BASE_URL)
    restoreEnv('BANKR_MODEL', originalEnv.BANKR_MODEL)
    restoreEnv('OPENROUTER_API_KEY', originalEnv.OPENROUTER_API_KEY)
    restoreEnv('DEEPSEEK_API_KEY', originalEnv.DEEPSEEK_API_KEY)
    restoreEnv('MIMO_API_KEY', originalEnv.MIMO_API_KEY)
    restoreEnv('CONCENTRATE_API_KEY', originalEnv.CONCENTRATE_API_KEY)
    restoreEnv('CONCENTRATE_BASE_URL', originalEnv.CONCENTRATE_BASE_URL)
    restoreEnv('CONCENTRATE_MODEL', originalEnv.CONCENTRATE_MODEL)
    restoreEnv('OPENGATEWAY_API_KEY', originalEnv.OPENGATEWAY_API_KEY)
    restoreEnv('OPENGATEWAY_BASE_URL', originalEnv.OPENGATEWAY_BASE_URL)
    restoreEnv('OPENCODE_API_KEY', originalEnv.OPENCODE_API_KEY)
    restoreEnv('OPENCLAUDE_PROVIDER_PROFILE_ENV_APPLIED', originalEnv.OPENCLAUDE_PROVIDER_PROFILE_ENV_APPLIED)
    restoreEnv('OPENCLAUDE_PROVIDER_PROFILE_ENV_APPLIED_ID', originalEnv.OPENCLAUDE_PROVIDER_PROFILE_ENV_APPLIED_ID)
    restoreEnv('OPENCLAUDE_STREAM_IDLE_TIMEOUT_MS', originalEnv.OPENCLAUDE_STREAM_IDLE_TIMEOUT_MS)
    globalThis.fetch = originalFetch
    _clearRegistryForTesting()
    ensureIntegrationsLoaded()
  } finally {
    releaseSharedMutationLock()
  }
})


test('OPENAI_API_KEYS rejects placeholder values before sending requests', async () => {
  const authorizations: Array<string | null> = []

  process.env.OPENCLAUDE_USE_OPENAI = '1'
  process.env.OPENAI_BASE_URL = 'https://api.openai.com/v1'
  process.env.OPENAI_MODEL = 'gpt-5.5'
  process.env.OPENAI_API_KEYS = 'key-a,SUA_CHAVE'
  process.env.OPENAI_API_KEY = 'single-key-should-not-hide-invalid-pool'

  globalThis.fetch = (async (_input, init) => {
    const headers = init?.headers as Record<string, string> | undefined
    authorizations.push(headers?.Authorization ?? headers?.authorization ?? null)
    return makeChatCompletionResponse('gpt-5.5')
  }) as unknown as FetchType

  const client = createOpenAIShimClient({}) as OpenAIShimClient
  await expect(
    client.beta.messages.create({
      model: 'gpt-5.5',
      messages: [{ role: 'user', content: 'hello' }],
      max_tokens: 32,
      stream: false,
    }),
  ).rejects.toThrow(/invalid credential placeholder|Authentication failed/)

  expect(authorizations).toEqual([])
})

test('OPENAI_API_KEYS rotates to the next key on rate-limit failure', async () => {
  const authorizations: Array<string | null> = []

  process.env.OPENCLAUDE_USE_OPENAI = '1'
  process.env.OPENAI_BASE_URL = 'https://api.openai.com/v1'
  process.env.OPENAI_MODEL = 'gpt-5.5'
  process.env.OPENAI_API_KEYS = 'key-a,key-b'
  process.env.OPENAI_API_KEY = 'single-key-should-not-win'

  globalThis.fetch = (async (_input, init) => {
    const headers = init?.headers as Record<string, string> | undefined
    authorizations.push(headers?.Authorization ?? headers?.authorization ?? null)

    if (authorizations.length === 1) {
      return new Response(JSON.stringify({ error: { message: 'rate limited' } }), {
        status: 429,
        headers: { 'Content-Type': 'application/json' },
      })
    }

    return makeChatCompletionResponse('gpt-5.5')
  }) as unknown as FetchType

  const client = createOpenAIShimClient({}) as OpenAIShimClient
  await client.beta.messages.create({
    model: 'gpt-5.5',
    messages: [{ role: 'user', content: 'hello' }],
    max_tokens: 32,
    stream: false,
  })

  expect(authorizations).toEqual(['Bearer key-a', 'Bearer key-b'])
})

test.each([
  { body: 'Too many requests, try again in 30s', retries: true },
  { body: 'Rate limit exceeded for this API key', retries: true },
  { body: 'Rate limit exceeded for this API key, streaming is disabled', retries: true },
  { body: 'Rate limit exceeded for this API key, currently streaming is disabled', retries: true },
  { body: 'Rate limit exceeded for this OAuth token', retries: true },
  { body: 'Too many requests; no tokens remaining in the rate limit bucket', retries: true },
  { body: 'Too many requests; empty token bucket', retries: true },
  { body: 'Too many requests; no tokens found in the rate limit bucket', retries: true },
  { body: 'Rate limit exceeded for this API key: bad gateway', retries: true },
  { body: 'Rate limit exceeded for this API key: upstream response is empty', retries: true },
  { body: 'Rate limit exceeded for this API key, bad gateway', retries: true },
  { body: 'Rate limit exceeded for this API key, empty response received', retries: true },
  { body: 'Token is invalid; too many requests', retries: false },
  { body: 'No API key was provided; too many requests', retries: false },
  { body: 'No valid API key found; too many requests', retries: false },
  { body: 'No API key found; too many requests', retries: false },
  { body: 'No token provided; rate limit exceeded', retries: false },
  { body: 'API key is empty; too many requests', retries: false },
  { body: '{"error":{"code":"bad_api_key","message":"Too many requests"}}', retries: false },
  { body: 'Too many requests; your API key is no longer valid', retries: false },
  { body: 'Too many requests; your API key does not exist', retries: false },
  { body: 'Too many requests; API key, which is no longer valid', retries: false },
  { body: 'API key, now empty; too many requests', retries: false },
  { body: 'Account disabled; too many requests', retries: false },
  { body: '{"error":{"code":"account_disabled","message":"Too many requests"}}', retries: false },
  { body: 'Key is invalid; too many requests', retries: false },
  { body: 'API key has been permanently disabled; too many requests', retries: false },
  { body: 'Token has been permanently disabled; too many requests', retries: false },
  { body: 'Rate limit exceeded; API key is invalid', retries: false },
  { body: 'Rate limit exceeded; API key\nis invalid', retries: false },
  { body: '{"error":{"code":"rate_limit_exceeded"}}', retries: true },
  { body: '', retries: false },
  { body: 'Try again later', retries: false },
  { body: 'Forbidden: too many requests', retries: false },
  { body: 'Quota exceeded; too many requests', retries: false },
  { body: 'Too many requests', retries: false, noRetry: true },
  { body: '{"message":"Too many requests","type":"overloaded_error"}', retries: true },
  { body: '{"message":"Too many requests","type":"overloaded_error"}', retries: false, noRetry: true },
  { body: 'Too many requests: {"type":"overloaded_error"}', retries: false, noRetry: true },
  { body: 'Too many requests: {"type":"overloaded_error"}', retries: false, noRetry: true, remote: true },
  { body: 'Too many requests', retries: false, noRetry: true, remote: true },
  { body: '{"error":{"code":"rate_limit_exceeded"}}', retries: false, noRetry: true, remote: true },
  { body: 'Too many requests', retries: true, remote: true },
  { body: 'Too many requests', retries: true, baseUrl: 'https://billing.example.com/v1' },
  { body: '{"error":{"code":"rate_limit_exceeded"}}', retries: true, baseUrl: 'https://billing.example.com/v1' },
  { body: 'Too many requests', retries: false, noRetry: true, baseUrl: 'https://billing.example.com/v1' },
  { body: 'Quota exceeded; too many requests', retries: false, baseUrl: 'https://billing.example.com/v1' },
  { body: 'Too many requests', retries: true, status: 429, baseUrl: 'https://billing.example.com/v1' },
  { body: 'Billing required; too many requests', retries: false, status: 429, baseUrl: 'https://billing.example.com/v1' },
])('throttle responses through the shim and retry loop: %j', async ({ body, retries, noRetry, remote, baseUrl, status = 403 }) => {
  const restoreRetryEnv = snapshotEnv(['OPENCLAUDE_RETRY_DELAY_MS', 'OPENCLAUDE_USE_OPENAI', 'OPENCLAUDE_REMOTE', 'OPENAI_BASE_URL'])
  if (baseUrl) process.env.OPENAI_BASE_URL = baseUrl
  if (remote) process.env.OPENCLAUDE_REMOTE = '1'
  else delete process.env.OPENCLAUDE_REMOTE
  process.env.OPENCLAUDE_RETRY_DELAY_MS = '1'
  process.env.OPENCLAUDE_USE_OPENAI = '1'
  let attempts = 0
  globalThis.fetch = asMockFetch(mock(async () => {
    attempts++
    return attempts === 1
      ? new Response(body, {
          status,
          headers: noRetry ? { 'x-should-retry': 'false' } : {},
        })
      : makeChatCompletionResponse('gpt-5.5')
  }))
  const client = createOpenAIShimClient({}) as Anthropic
  const countdowns: unknown[] = []
  const retryCategories: string[] = []
  let caught: unknown
  let result: unknown
  try {
    const generator = withRetry(
      async () => client,
      api => api.beta.messages.create({
        model: 'gpt-5.5',
        messages: [{ role: 'user', content: 'hello' }],
        max_tokens: 32,
        stream: false,
      }),
      { maxRetries: 2, model: 'gpt-5.5', thinkingConfig: { type: 'disabled' } },
    )
    while (true) {
      const next = await generator.next()
      if (next.done) {
        result = next.value
        break
      }
      countdowns.push(next.value)
      // QueryEngine uses this same projection for public SDK api_retry events.
      retryCategories.push(categorizeRetryableAPIError(next.value.error))
    }
  } catch (error) {
    caught = error
  } finally {
    restoreRetryEnv()
  }
  expect(attempts).toBe(retries ? 2 : 1)
  expect(retryCategories).toEqual(retries ? ['rate_limit'] : [])
  if (retries) {
    expect(caught).toBeUndefined()
    expect(result).toMatchObject({ content: [{ type: 'text', text: 'ok' }] })
    expect(countdowns).toEqual([expect.objectContaining({
      type: 'system', subtype: 'api_error', retryAttempt: 1, maxRetries: 2,
    })])
  } else {
    expect(caught).toBeInstanceOf(CannotRetryError)
    expect(countdowns).toEqual([])
    if (/account|key|token/i.test(body)) {
      const message = getAssistantMessageFromError((caught as CannotRetryError).originalError, 'gpt-5.5')
      expect(JSON.stringify(message)).toContain('Authentication failed')
      expect(JSON.stringify(message)).not.toContain('Provider rate limit reached')
    }
  }
})

test.each([
  'Too many requests',
  '{"error":{"code":"rate_limit_exceeded","message":"Too many requests"}}',
])('throttle-403 exhausts the bounded retry budget with rate-limit guidance: %s', async body => {
  const restoreRetryEnv = snapshotEnv(['OPENCLAUDE_RETRY_DELAY_MS', 'OPENCLAUDE_USE_OPENAI'])
  process.env.OPENCLAUDE_RETRY_DELAY_MS = '1'
  process.env.OPENCLAUDE_USE_OPENAI = '1'
  let attempts = 0
  globalThis.fetch = asMockFetch(mock(async () => {
    attempts++
    return new Response(body, { status: 403, headers: { 'request-id': 'throttle-request' } })
  }))
  const client = createOpenAIShimClient({}) as Anthropic
  let caught: unknown
  try {
    for await (const _ of withRetry(
      async () => client,
      api => api.beta.messages.create({
        model: 'gpt-5.5', messages: [{ role: 'user', content: 'hello' }], max_tokens: 32,
      }),
      { maxRetries: 2, model: 'gpt-5.5', thinkingConfig: { type: 'disabled' } },
    )) { /* drain countdowns */ }
  } catch (error) {
    caught = error
  } finally {
    restoreRetryEnv()
  }
  expect(attempts).toBe(3)
  expect(caught).toBeInstanceOf(CannotRetryError)
  const originalError = (caught as CannotRetryError).originalError as APIError
  expect(originalError.status).toBe(403)
  expect(originalError.requestID).toBe('throttle-request')
  if (body.startsWith('{')) expect(originalError.error).toEqual(JSON.parse(body))
  const message = getAssistantMessageFromError(originalError, 'gpt-5.5')
  expect(JSON.stringify(message)).toContain('Provider rate limit reached')
  expect(JSON.stringify(message)).not.toContain('Authentication failed')
})

test.each([
  { body: 'Rate limit exceeded for this OAuth token', recoverable: true },
  { body: 'Rate limit exceeded for this API key, bad gateway', recoverable: true },
  { body: 'Account disabled; too many requests', recoverable: false },
  { body: 'No API key was provided; too many requests', recoverable: false },
  { body: 'No valid API key found; too many requests', recoverable: false },
  { body: 'Too many requests; API key, which is no longer valid', recoverable: false },
  { body: '{"error":{"code":"bad_api_key","message":"Too many requests"}}', recoverable: false },
  { body: '{"error":{"code":"account_deactivated","message":"Too many requests"}}', recoverable: false },
])('throttle-403 credential recovery follows fault precedence: %j', async ({ body, recoverable }) => {
  const restorePoolEnv = snapshotEnv(['OPENCLAUDE_USE_OPENAI', 'OPENAI_API_KEYS', 'OPENAI_API_KEY'])
  try {
    jest.useFakeTimers()
    process.env.OPENCLAUDE_USE_OPENAI = '1'
    process.env.OPENAI_API_KEYS = 'key-a,key-b'
    delete process.env.OPENAI_API_KEY
    const authorizations: Array<string | null> = []
    globalThis.fetch = asMockFetch(mock(async (_input, init) => {
      const headers = new Headers(init?.headers)
      authorizations.push(headers.get('authorization'))
      return authorizations.length === 1
        ? new Response(body, { status: 403 })
        : makeChatCompletionResponse('gpt-5.5')
    }))
    const client = createOpenAIShimClient({}) as Anthropic
    const request = () => client.beta.messages.create({
      model: 'gpt-5.5', messages: [{ role: 'user', content: 'hello' }], max_tokens: 32,
    })
    await request()
    await request()
    expect(authorizations).toEqual(['Bearer key-a', 'Bearer key-b', 'Bearer key-b'])
    jest.advanceTimersByTime(30_001)
    await request()
    expect(authorizations).toEqual([
      'Bearer key-a', 'Bearer key-b', 'Bearer key-b', recoverable ? 'Bearer key-a' : 'Bearer key-b',
    ])
  } finally {
    restorePoolEnv()
  }
})

test('GitHub 429 cools the active pooled credential before retrying', async () => {
  const authorizations: Array<string | null> = []

  process.env.OPENCLAUDE_USE_GITHUB = '1'
  process.env.OPENAI_BASE_URL = 'https://models.github.ai/inference'
  process.env.OPENAI_API_KEYS = 'key-a,key-b'
  delete process.env.OPENAI_API_KEY

  globalThis.fetch = (async (_input, init) => {
    const headers = init?.headers as Record<string, string> | undefined
    authorizations.push(headers?.Authorization ?? headers?.authorization ?? null)
    if (authorizations.length === 1) {
      return new Response(JSON.stringify({ error: { message: 'rate limited' } }), {
        status: 429,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    return makeChatCompletionResponse('gpt-5.5')
  }) as unknown as FetchType

  const client = createOpenAIShimClient({}) as OpenAIShimClient
  await client.beta.messages.create({
    model: 'gpt-5.5',
    messages: [{ role: 'user', content: 'hello' }],
    max_tokens: 32,
    stream: false,
  })

  expect(authorizations).toEqual(['Bearer key-a', 'Bearer key-b'])
})

test('GitHub 429 stops when every pooled credential is cooling down', async () => {
  const authorizations: Array<string | null> = []

  process.env.OPENCLAUDE_USE_GITHUB = '1'
  process.env.OPENAI_BASE_URL = 'https://models.github.ai/inference'
  process.env.OPENAI_API_KEYS = 'key-a,key-b'
  delete process.env.OPENAI_API_KEY

  globalThis.fetch = (async (_input, init) => {
    const headers = init?.headers as Record<string, string> | undefined
    authorizations.push(headers?.Authorization ?? headers?.authorization ?? null)
    return new Response(JSON.stringify({ error: { message: 'rate limited' } }), {
      status: 429,
      headers: { 'Content-Type': 'application/json' },
    })
  }) as unknown as FetchType

  const client = createOpenAIShimClient({}) as OpenAIShimClient
  await expect(
    client.beta.messages.create({
      model: 'gpt-5.5',
      messages: [{ role: 'user', content: 'hello' }],
      max_tokens: 32,
      stream: false,
    }),
  ).rejects.toThrow('rate limited')

  expect(authorizations).toEqual(['Bearer key-a', 'Bearer key-b'])
})


test('OPENAI_API_KEYS does not reuse a cooled-down key after every key is rate-limited', async () => {
  const authorizations: Array<string | null> = []

  process.env.OPENCLAUDE_USE_OPENAI = '1'
  process.env.OPENAI_BASE_URL = 'https://api.openai.com/v1'
  process.env.OPENAI_MODEL = 'gpt-5.5'
  process.env.OPENAI_API_KEYS = 'key-a,key-b'
  delete process.env.OPENAI_API_KEY

  globalThis.fetch = (async (_input, init) => {
    const headers = init?.headers as Record<string, string> | undefined
    authorizations.push(headers?.Authorization ?? headers?.authorization ?? null)
    return new Response(JSON.stringify({ error: { message: 'rate limited' } }), {
      status: 429,
      headers: { 'Content-Type': 'application/json' },
    })
  }) as unknown as FetchType

  const client = createOpenAIShimClient({}) as OpenAIShimClient
  await expect(
    client.beta.messages.create({
      model: 'gpt-5.5',
      messages: [{ role: 'user', content: 'hello' }],
      max_tokens: 32,
      stream: false,
    }),
  ).rejects.toThrow()

  expect(authorizations).toEqual(['Bearer key-a', 'Bearer key-b'])
})

test('comma-separated OPENAI_API_KEY rotates to the next key on rate-limit failure', async () => {
  const authorizations: Array<string | null> = []

  process.env.OPENCLAUDE_USE_OPENAI = '1'
  process.env.OPENAI_BASE_URL = 'https://api.openai.com/v1'
  process.env.OPENAI_MODEL = 'gpt-5.5'
  process.env.OPENAI_API_KEY = 'key-a,key-b'
  delete process.env.OPENAI_API_KEYS

  globalThis.fetch = (async (_input, init) => {
    const headers = init?.headers as Record<string, string> | undefined
    authorizations.push(headers?.Authorization ?? headers?.authorization ?? null)

    if (authorizations.length === 1) {
      return new Response(JSON.stringify({ error: { message: 'rate limited' } }), {
        status: 429,
        headers: { 'Content-Type': 'application/json' },
      })
    }

    return makeChatCompletionResponse('gpt-5.5')
  }) as unknown as FetchType

  const client = createOpenAIShimClient({}) as OpenAIShimClient
  await client.beta.messages.create({
    model: 'gpt-5.5',
    messages: [{ role: 'user', content: 'hello' }],
    max_tokens: 32,
    stream: false,
  })

  expect(authorizations).toEqual(['Bearer key-a', 'Bearer key-b'])
})

test('OPENAI_API_KEYS does not rotate through pool on provider 5xx outage', async () => {
  const authorizations: Array<string | null> = []

  process.env.OPENCLAUDE_USE_OPENAI = '1'
  process.env.OPENAI_BASE_URL = 'https://api.openai.com/v1'
  process.env.OPENAI_MODEL = 'gpt-5.5'
  process.env.OPENAI_API_KEYS = 'key-a,key-b'
  delete process.env.OPENAI_API_KEY

  globalThis.fetch = (async (_input, init) => {
    const headers = init?.headers as Record<string, string> | undefined
    authorizations.push(headers?.Authorization ?? headers?.authorization ?? null)

    return new Response(JSON.stringify({ error: { message: 'server error' } }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    })
  }) as unknown as FetchType

  const client = createOpenAIShimClient({}) as OpenAIShimClient
  await expect(
    client.beta.messages.create({
      model: 'gpt-5.5',
      messages: [{ role: 'user', content: 'hello' }],
      max_tokens: 32,
      stream: false,
    }),
  ).rejects.toThrow()

  expect(authorizations).toEqual(['Bearer key-a'])
})

test('OPENAI_API_KEYS preserves cooldown state across client requests', async () => {
  const authorizations: Array<string | null> = []

  process.env.OPENCLAUDE_USE_OPENAI = '1'
  process.env.OPENAI_BASE_URL = 'https://api.openai.com/v1'
  process.env.OPENAI_MODEL = 'gpt-5.5'
  process.env.OPENAI_API_KEYS = 'key-a,key-b'

  globalThis.fetch = (async (_input, init) => {
    const headers = init?.headers as Record<string, string> | undefined
    authorizations.push(headers?.Authorization ?? headers?.authorization ?? null)

    if (authorizations.length === 1) {
      return new Response(JSON.stringify({ error: { message: 'rate limited' } }), {
        status: 429,
        headers: { 'Content-Type': 'application/json' },
      })
    }

    return makeChatCompletionResponse('gpt-5.5')
  }) as unknown as FetchType

  const client = createOpenAIShimClient({}) as OpenAIShimClient
  for (let i = 0; i < 2; i++) {
    await client.beta.messages.create({
      model: 'gpt-5.5',
      messages: [{ role: 'user', content: 'hello' }],
      max_tokens: 32,
      stream: false,
    })
  }

  expect(authorizations).toEqual([
    'Bearer key-a',
    'Bearer key-b',
    'Bearer key-b',
  ])
})


test('OPENAI_API_KEYS does not reuse auth-disabled credentials across client requests', async () => {
  const authorizations: Array<string | null> = []

  process.env.OPENCLAUDE_USE_OPENAI = '1'
  process.env.OPENAI_BASE_URL = 'https://api.openai.com/v1'
  process.env.OPENAI_MODEL = 'gpt-5.5'
  process.env.OPENAI_API_KEYS = 'key-a,key-b'
  delete process.env.OPENAI_API_KEY

  globalThis.fetch = (async (_input, init) => {
    const headers = init?.headers as Record<string, string> | undefined
    authorizations.push(headers?.Authorization ?? headers?.authorization ?? null)

    return new Response(JSON.stringify({ error: { message: 'unauthorized' } }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    })
  }) as unknown as FetchType

  const client = createOpenAIShimClient({}) as OpenAIShimClient
  await expect(
    client.beta.messages.create({
      model: 'gpt-5.5',
      messages: [{ role: 'user', content: 'hello' }],
      max_tokens: 32,
      stream: false,
    }),
  ).rejects.toThrow()

  await expect(
    client.beta.messages.create({
      model: 'gpt-5.5',
      messages: [{ role: 'user', content: 'hello again' }],
      max_tokens: 32,
      stream: false,
    }),
  ).rejects.toThrow()

  expect(authorizations).toEqual(['Bearer key-a', 'Bearer key-b'])
})

test('OPENAI_API_KEYS permanently evicts 403 auth failures', async () => {
  const authorizations: Array<string | null> = []

  process.env.OPENCLAUDE_USE_OPENAI = '1'
  process.env.OPENAI_BASE_URL = 'https://api.openai.com/v1'
  process.env.OPENAI_MODEL = 'gpt-5.5'
  process.env.OPENAI_API_KEYS = 'key-a,key-b'
  delete process.env.OPENAI_API_KEY

  globalThis.fetch = (async (_input, init) => {
    const headers = init?.headers as Record<string, string> | undefined
    authorizations.push(headers?.Authorization ?? headers?.authorization ?? null)

    return new Response(JSON.stringify({ error: { message: 'forbidden' } }), {
      status: 403,
      headers: { 'Content-Type': 'application/json' },
    })
  }) as unknown as FetchType

  const client = createOpenAIShimClient({}) as OpenAIShimClient
  await expect(
    client.beta.messages.create({
      model: 'gpt-5.5',
      messages: [{ role: 'user', content: 'hello' }],
      max_tokens: 32,
      stream: false,
    }),
  ).rejects.toThrow()

  await expect(
    client.beta.messages.create({
      model: 'gpt-5.5',
      messages: [{ role: 'user', content: 'hello again' }],
      max_tokens: 32,
      stream: false,
    }),
  ).rejects.toThrow()

  expect(authorizations).toEqual(['Bearer key-a', 'Bearer key-b'])
})

test('strips credentials and query params from URL in fetch network error message', async () => {
  process.env.OPENAI_BASE_URL =
    'https://user:password@internal.example.test/v1?token=abc123'
  process.env.OPENAI_API_KEY = 'test-key'

  globalThis.fetch = asMockFetch(mock(async () => {
    throw new TypeError(
      'fetch failed https://user:password@internal.example.test/v1?token=abc123/chat/completions',
    )
  }))

  const client = createOpenAIShimClient({}) as OpenAIShimClient

  let caught: unknown
  try {
    await client.beta.messages.create({
      model: 'test-model',
      messages: [{ role: 'user', content: 'hello' }],
      max_tokens: 64,
      stream: false,
    })
  } catch (error) {
    caught = error
  }

  const message = (caught as Error).message
  expect(message).toContain('internal.example.test')
  expect(message).toContain('fetch failed')
  expect(message).not.toContain('password')
  expect(message).not.toContain('user:')
  expect(message).not.toContain('token=abc123')
})

test('redacts configured secrets from HTTP error messages', async () => {
  process.env.OPENAI_API_KEY = 'super-secret-key'

  globalThis.fetch = asMockFetch(mock(async () => new Response(
    JSON.stringify({ error: { message: 'upstream rejected super-secret-key' } }),
    { status: 400, headers: { 'Content-Type': 'application/json' } },
  )))

  const client = createOpenAIShimClient({}) as OpenAIShimClient

  const error = await client.beta.messages
    .create({
      model: 'test-model',
      messages: [{ role: 'user', content: 'hello' }],
      max_tokens: 64,
      stream: false,
    })
    .then(
      () => undefined,
      (caught: unknown) => caught as Error,
    )

  expect(error?.message).toContain('upstream rejected')
  expect(error?.message).not.toContain('super-secret-key')
})

test('classifies localhost transport failures with actionable category marker', async () => {
  process.env.OPENAI_BASE_URL = 'http://localhost:11434/v1'

  const transportError = Object.assign(new TypeError('fetch failed'), {
    code: 'ECONNREFUSED',
  })

  globalThis.fetch = asMockFetch(mock(async () => {
    throw transportError
  }))

  const client = createOpenAIShimClient({}) as OpenAIShimClient

  await expect(
    client.beta.messages.create({
      model: 'qwen2.5-coder:7b',
      messages: [{ role: 'user', content: 'hello' }],
      max_tokens: 64,
      stream: false,
    }),
  ).rejects.toThrow('openai_category=connection_refused')

  await expect(
    client.beta.messages.create({
      model: 'qwen2.5-coder:7b',
      messages: [{ role: 'user', content: 'hello' }],
      max_tokens: 64,
      stream: false,
    }),
  ).rejects.toThrow('local server is running')
})

test('transport failures are not labeled with HTTP status 503', async () => {
  // Issue #971: ENETDOWN (and other transport errors) are emitted before any
  // HTTP response is received. Reporting them as "503" makes users believe the
  // upstream server returned 503 Service Unavailable.
  process.env.OPENAI_BASE_URL = 'https://intranet.example.test/v1'

  const transportError = Object.assign(new TypeError('fetch failed'), {
    code: 'ENETDOWN',
  })

  globalThis.fetch = asMockFetch(mock(async () => {
    throw transportError
  }))

  const client = createOpenAIShimClient({}) as OpenAIShimClient

  let caught: unknown
  try {
    await client.beta.messages.create({
      model: 'gpt-4o-mini',
      messages: [{ role: 'user', content: 'hello' }],
      max_tokens: 64,
      stream: false,
    })
  } catch (error) {
    caught = error
  }

  expect(caught).toBeDefined()
  const err = caught as { status?: number; message: string; constructor: { name: string } }
  expect(err.constructor.name).toBe('APIConnectionError')
  expect(err.status).toBeUndefined()
  expect(err.message).not.toMatch(/^503\b/)
  expect(err.message).toContain('OpenAI API transport error')
  expect(err.message).toContain('code=ENETDOWN')
  expect(err.message).toContain('openai_category=network_error')
})

test('propagates AbortError without wrapping it as transport failure', async () => {
  process.env.OPENAI_BASE_URL = 'http://localhost:11434/v1'

  const abortError = new DOMException('The operation was aborted.', 'AbortError')
  globalThis.fetch = asMockFetch(mock(async () => {
    throw abortError
  }))

  const controller = new AbortController()
  controller.abort()

  const client = createOpenAIShimClient({}) as OpenAIShimClient

  await expect(
    client.beta.messages.create(
      {
        model: 'qwen2.5-coder:7b',
        messages: [{ role: 'user', content: 'hello' }],
        max_tokens: 64,
        stream: false,
      },
      { signal: controller.signal },
    ),
  ).rejects.toBe(controller.signal.reason)
})

test('classifies chat-completions endpoint 404 failures with endpoint_not_found marker', async () => {
  process.env.OPENAI_BASE_URL = 'http://localhost:11434'

  globalThis.fetch = asMockFetch(mock(async () =>
    new Response('Not Found', {
      status: 404,
      headers: {
        'Content-Type': 'text/plain',
      },
    })))

  const client = createOpenAIShimClient({}) as OpenAIShimClient

  await expect(
    client.beta.messages.create({
      model: 'qwen2.5-coder:7b',
      messages: [{ role: 'user', content: 'hello' }],
      max_tokens: 64,
      stream: false,
    }),
  ).rejects.toThrow('openai_category=endpoint_not_found')
})















// --- retry helper unit tests ------------------------------------------------

test('formats retry guidance from server response headers', () => {
  expect(formatRetryAfterHint(new Response(null, { headers: { 'retry-after': '12' } })))
    .toBe(' (Retry-After: 12)')
  expect(formatRetryAfterHint(new Response())).toBe('')
})

test('waits for the requested retry delay', async () => {
  let scheduledDelay: number | undefined
  let runScheduledCallback: (() => void) | undefined
  let settled = false

  const pending = sleepMs(5, (callback, delay) => {
    scheduledDelay = delay
    runScheduledCallback = callback
  })
  void pending.then(() => {
    settled = true
  })

  expect(scheduledDelay).toBe(5)
  expect(settled).toBe(false)
  runScheduledCallback?.()
  await pending
  expect(settled).toBe(true)
})
