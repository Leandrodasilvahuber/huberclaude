import type Anthropic from '@anthropic-ai/sdk'
import {
  convertEffortValueToLevel,
  type EffortValue,
  resolveAppliedEffort,
  resolveModelReasoningControl,
  modelSupportsShimReasoningEffort,
  modelSupportsWireEffort,
  shimWireEffort,
  type OpenAIShimEffortLevel,
} from 'src/utils/effort.js'
import { getUserAgent } from 'src/utils/http.js'
import { getAPIProvider } from 'src/utils/model/providers.js'
import { isEnvTruthy } from '../../utils/envUtils.js'
import { resolveOpenAIShimRuntimeContext } from '../../integrations/runtimeMetadata.js'

export type ProviderOverride = { model: string; baseURL: string; apiKey: string }
import { getApiTimeoutMs } from './openaiShim/transport.js'

/**
 * HuberClaude only talks to OpenRouter, through the OpenAI-compatible shim.
 * The shim reads OPENAI_BASE_URL / OPENAI_API_KEY / OPENAI_MODEL, which
 * applyOpenRouterConfigToEnv() points at OpenRouter.
 */
export async function getAnthropicClient({
  maxRetries,
  model,
  providerOverride,
  effortValue,
}: {
  apiKey?: string
  maxRetries: number
  model?: string
  fetchOverride?: unknown
  source?: string
  providerOverride?: ProviderOverride
  effortValue?: EffortValue
}): Promise<Anthropic> {
  // Convert the runtime effort value to the OpenAI-shaped enum the shim
  // expects. Undefined → shim falls back to descriptor/alias defaults.
  const effortProcessEnv = providerOverride
    ? { ...process.env, OPENAI_AZURE_STYLE: undefined }
    : process.env
  const effortModel = providerOverride?.model ?? model
  const effortBaseUrl =
    providerOverride?.baseURL ??
    process.env.OPENAI_BASE_URL ??
    process.env.OPENAI_API_BASE
  const effortRuntimeContext = effortModel
    ? resolveOpenAIShimRuntimeContext({
      processEnv: effortProcessEnv,
      baseUrl: effortBaseUrl,
      model: effortModel,
      preferBaseUrlRoute:
        providerOverride !== undefined || isEnvTruthy(process.env.OPENCLAUDE_USE_OPENAI),
    })
    : undefined
  const effortShimConfig = effortRuntimeContext?.openaiShimConfig
  const effortContext = effortRuntimeContext
      ? {
        routeId: effortRuntimeContext.routeId ?? 'custom',
        useRuntimeFallback: false,
        openaiShimConfig: effortShimConfig,
        baseUrl: effortBaseUrl,
        processEnv: effortProcessEnv,
        // Per-agent overrides always use the OpenAI-compatible shim, regardless
        // of the parent session's provider.
        apiProvider: providerOverride ? 'openai' as const : getAPIProvider(),
      }
    : undefined
  const supportsShimReasoningEffort = effortModel
    ? effortShimConfig
      ? modelSupportsShimReasoningEffort(
        effortModel,
        effortShimConfig.thinkingRequestFormat,
        effortShimConfig.removeBodyFields,
        effortContext,
      )
      : modelSupportsWireEffort(effortModel, effortContext)
    : false
  const reasoningControl = effortModel
    ? resolveModelReasoningControl(effortModel, effortContext)
    : undefined
  const k3ReasoningControl =
    reasoningControl?.source === 'metadata' &&
    reasoningControl.wireFormat === 'reasoning_effort' &&
    reasoningControl.levels.length === 3 &&
    reasoningControl.levels.includes('low') &&
    reasoningControl.levels.includes('high') &&
    reasoningControl.levels.includes('max')
  // The direct API distinguishes max from xhigh on models that list both.
  const openAIAllowsMax = effortRuntimeContext?.routeId === 'openai' &&
    reasoningControl?.levels.includes('max')
  const appliedEffort = effortModel && effortValue !== undefined
    ? resolveAppliedEffort(
      effortModel,
      effortValue,
      effortContext,
    )
    : undefined
  const appliedEffortLevel = appliedEffort === undefined
    ? undefined
    : convertEffortValueToLevel(appliedEffort)
  const shimReasoningEffort: OpenAIShimEffortLevel | undefined =
    appliedEffortLevel !== undefined && supportsShimReasoningEffort
      ? (reasoningControl?.source === 'metadata' &&
          reasoningControl.wireFormat === 'reasoning_effort' &&
          appliedEffortLevel === 'max' &&
          (k3ReasoningControl || openAIAllowsMax)
            ? 'max'
          : shimWireEffort(effortModel ?? '', appliedEffortLevel))
      : undefined

  const { createOpenAIShimClient } = await import('./openaiShim.js')
  return createOpenAIShimClient({
    defaultHeaders: { 'User-Agent': getUserAgent() },
    maxRetries,
    timeout: getApiTimeoutMs(),
    ...(providerOverride ? { providerOverride } : {}),
    reasoningEffort: shimReasoningEffort,
  }) as unknown as Anthropic
}

export const CLIENT_REQUEST_ID_HEADER = 'x-client-request-id'
