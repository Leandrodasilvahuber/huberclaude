import type {
  GatewayDescriptor,
  TransportKind,
  VendorDescriptor,
} from './descriptors.js'
import {
  ensureIntegrationsLoaded,
  filterAvailableCatalogEntries,
  getGateway,
  getVendor,
} from './index.js'
import { hasUsableOpenAICredential } from '../services/api/credentialPool.js'

/**
 * HuberClaude só conversa com o OpenRouter. As únicas rotas são `openrouter`
 * e `custom` (base URL trocada pelo usuário ou por um agente específico).
 */
export type RouteDescriptor = GatewayDescriptor | VendorDescriptor

const OPENROUTER_HOST = 'openrouter.ai'

export function getRouteDescriptor(routeId: string): RouteDescriptor | null {
  ensureIntegrationsLoaded()
  return getGateway(routeId) ?? getVendor(routeId) ?? null
}

export function getRouteLabel(routeId: string): string | null {
  return getRouteDescriptor(routeId)?.label ?? null
}

export function getRouteDefaultBaseUrl(routeId: string): string | undefined {
  return getRouteDescriptor(routeId)?.defaultBaseUrl
}

export function getRouteDefaultModel(routeId: string): string | undefined {
  const descriptor = getRouteDescriptor(routeId)
  if (!descriptor) return undefined
  if ('defaultModel' in descriptor && descriptor.defaultModel) {
    return descriptor.defaultModel
  }
  const models = filterAvailableCatalogEntries(descriptor.catalog?.models ?? [])
  return (models.find(model => model.default) ?? models[0])?.apiName
}

export function getTransportKindForRoute(routeId: string): TransportKind {
  return (
    getRouteDescriptor(routeId)?.transportConfig.kind ?? 'openai-compatible'
  )
}

export function getRouteCredentialEnvVars(routeId: string): string[] {
  return routeId === 'openrouter'
    ? ['OPENROUTER_API_KEY', 'OPENAI_API_KEYS', 'OPENAI_API_KEY']
    : ['OPENAI_API_KEYS', 'OPENAI_API_KEY']
}

export function resolveRouteIdFromBaseUrl(baseUrl?: string): string | null {
  if (!baseUrl?.trim()) return null
  try {
    const host = new URL(baseUrl).hostname.toLowerCase()
    return host === OPENROUTER_HOST || host.endsWith(`.${OPENROUTER_HOST}`)
      ? 'openrouter'
      : null
  } catch {
    return null
  }
}

export function resolveActiveRouteIdFromEnv(
  processEnv: NodeJS.ProcessEnv = process.env,
): 'openrouter' | 'custom' {
  const baseUrl =
    processEnv.OPENAI_BASE_URL?.trim() || processEnv.OPENAI_API_BASE?.trim()
  if (!baseUrl) return 'openrouter'
  return resolveRouteIdFromBaseUrl(baseUrl) ? 'openrouter' : 'custom'
}

/** A chave do OpenRouter nunca é enviada para outro host. */
export function resolveRouteCredentialValue(options?: {
  routeId?: string | null
  baseUrl?: string
  processEnv?: NodeJS.ProcessEnv
}): string | undefined {
  const processEnv = options?.processEnv ?? process.env
  const routeId = options?.baseUrl
    ? (resolveRouteIdFromBaseUrl(options.baseUrl) ?? 'custom')
    : (options?.routeId ?? resolveActiveRouteIdFromEnv(processEnv))
  for (const name of getRouteCredentialEnvVars(routeId)) {
    const value = processEnv[name]?.trim()
    if (value && hasUsableOpenAICredential(value)) return value
  }
  return undefined
}
