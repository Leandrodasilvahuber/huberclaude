import { DEFAULT_OPENROUTER_BASE_URL as DEFAULT_OPENAI_BASE_URL } from './openclaudeConfig.js'

function withTimeoutSignal(timeoutMs: number): {
  signal: AbortSignal
  clear: () => void
} {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), timeoutMs)
  return {
    signal: controller.signal,
    clear: () => clearTimeout(timeout),
  }
}

function getOpenAICompatibleModelsBaseUrl(baseUrl?: string): string {
  return (
    baseUrl || process.env.OPENAI_BASE_URL || DEFAULT_OPENAI_BASE_URL
  ).replace(/\/+$/, '')
}

function getOpenAICompatibleModelsUrl(
  baseUrl?: string,
  discoveryPath?: string,
): string {
  const resolvedBaseUrl = getOpenAICompatibleModelsBaseUrl(baseUrl)
  if (!discoveryPath?.trim()) {
    return `${resolvedBaseUrl}/models`
  }

  const parsedBaseUrl = new URL(resolvedBaseUrl)
  const resolvedUrl = new URL(
    discoveryPath.trim(),
    `${resolvedBaseUrl}/`,
  )
  if (resolvedUrl.origin !== parsedBaseUrl.origin) {
    throw new Error('Model discovery path must stay on the provider origin')
  }

  return resolvedUrl.toString()
}

export async function listOpenAICompatibleModels(options?: {
  baseUrl?: string
  apiKey?: string
  headers?: Record<string, string>
  path?: string
}): Promise<string[] | null> {
  const { signal, clear } = withTimeoutSignal(5000)
  try {
    const modelsUrl = getOpenAICompatibleModelsUrl(
      options?.baseUrl,
      options?.path,
    )
    const headers = {
      ...(options?.headers ?? {}),
      ...(options?.apiKey ? { Authorization: `Bearer ${options.apiKey}` } : {}),
    }
    const response = await fetch(
      modelsUrl,
      {
        method: 'GET',
        headers: Object.keys(headers).length > 0 ? headers : undefined,
        signal,
      },
    )
    if (!response.ok) {
      return null
    }

    const data = (await response.json()) as {
      data?: Array<{ id?: string }>
    }

    return Array.from(
      new Set(
        (data.data ?? [])
          .filter(model => Boolean(model.id))
          .map(model => model.id!),
      ),
    )
  } catch {
    return null
  } finally {
    clear()
  }
}

export async function fetchOpenAICompatibleModelsRaw(options?: {
  baseUrl?: string
  apiKey?: string
  headers?: Record<string, string>
  path?: string
}): Promise<Record<string, unknown>[] | null> {
  const { signal, clear } = withTimeoutSignal(5000)
  try {
    const modelsUrl = getOpenAICompatibleModelsUrl(
      options?.baseUrl,
      options?.path,
    )
    const headers = {
      ...(options?.headers ?? {}),
      ...(options?.apiKey ? { Authorization: `Bearer ${options.apiKey}` } : {}),
    }
    const response = await fetch(modelsUrl, {
      method: 'GET',
      headers: Object.keys(headers).length > 0 ? headers : undefined,
      signal,
    })
    if (!response.ok) {
      return null
    }

    const data = (await response.json()) as {
      data?: Array<Record<string, unknown>>
    }

    return data.data ?? null
  } catch {
    return null
  } finally {
    clear()
  }
}
