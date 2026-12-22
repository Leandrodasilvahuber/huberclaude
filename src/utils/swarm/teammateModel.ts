import { getConfiguredOpenAIModel } from '../../services/api/providerConfig.js'

/** Sem teammateDefaultModel em /config, os agentes usam o modelo da sessão. */
export function getHardcodedTeammateModelFallback(): string {
  return getConfiguredOpenAIModel()
}
