import type { AnalyticsMetadata_I_VERIFIED_THIS_IS_NOT_CODE_OR_FILEPATHS } from '../../services/analytics/index.js'

/** HuberClaude fala só com o OpenRouter, pela API compatível com OpenAI. */
export type APIProvider = 'openai'
export type LegacyAPIProvider = APIProvider

export function getAPIProvider(): APIProvider {
  return 'openai'
}

export function getAPIProviderForStatsig(): AnalyticsMetadata_I_VERIFIED_THIS_IS_NOT_CODE_OR_FILEPATHS {
  return getAPIProvider() as AnalyticsMetadata_I_VERIFIED_THIS_IS_NOT_CODE_OR_FILEPATHS
}

export function isFirstPartyAnthropicProvider(): boolean {
  return false
}

export function isCustomAnthropicProvider(): boolean {
  return false
}

export function usesAnthropicAccountFlow(): boolean {
  return false
}

export function isGithubNativeAnthropicMode(_resolvedModel?: string): boolean {
  return false
}

export function isFirstPartyAnthropicBaseUrl(): boolean {
  return false
}
