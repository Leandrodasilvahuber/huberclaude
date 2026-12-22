// src/integrations/index.ts
// Single loader entrypoint for descriptor modules.
// Runtime and tests must import this file before reading registry state.
//
// The generated descriptor catalog (~10k lines across 60+ modules) is NOT
// evaluated at import time. ensureIntegrationsLoaded() requires it on demand,
// and registry getters trigger it automatically via setRegistryLazyLoader, so
// startup paths that never read the registry skip the entire graph.

import {
  setRegistryLazyLoader,
  getAllAnthropicProxies,
  getAllBrands,
  getAllGateways,
  getAllModels,
  getAllVendors,
  getAnthropicProxy,
  getBrand,
  getBrandsForVendor,
  filterAvailableCatalogEntries,
  getCatalogEntriesForRoute,
  getCatalogForGateway,
  getCatalogForVendor,
  getGateway,
  getModel,
  getModelsForBrand,
  getModelsForGateway,
  getModelsForVendor,
  getVendor,
  registerAnthropicProxy,
  registerBrand,
  registerGateway,
  registerModel,
  registerVendor,
  validateIntegrationRegistry,
  _clearRegistryForTesting,
} from './registry.js'

let _loadingIntegrations = false

export function ensureIntegrationsLoaded(): void {
  // Reentrancy guard: the registration loops below read the registry, and a
  // read can fire the lazy-loader hook back into this function when it was
  // invoked explicitly while the hook was still armed.
  if (_loadingIntegrations) {
    return
  }
  _loadingIntegrations = true
  try {
    loadIntegrationArtifacts()
  } finally {
    _loadingIntegrations = false
  }
}

function loadIntegrationArtifacts(): void {
  // Lazy require: só avalia os descritores no primeiro uso.
  /* eslint-disable @typescript-eslint/no-require-imports */
  const { default: openrouter } =
    require('./gateways/openrouter.js') as typeof import('./gateways/openrouter.js')
  const modelGroups = [
    (require('./models/claude.js') as typeof import('./models/claude.js')).default,
    (require('./models/gpt.js') as typeof import('./models/gpt.js')).default,
    (require('./models/xai.js') as typeof import('./models/xai.js')).default,
  ]
  /* eslint-enable @typescript-eslint/no-require-imports */

  if (!getGateway(openrouter.id)) registerGateway(openrouter)
  for (const model of modelGroups.flat()) {
    if (!getModel(model.id)) registerModel(model)
  }
}

// Cheap side effect replacing the old eager ensureIntegrationsLoaded() call:
// the first registry read loads the catalog on demand.
setRegistryLazyLoader(ensureIntegrationsLoaded)

export {
  registerBrand,
  registerVendor,
  registerGateway,
  registerAnthropicProxy,
  registerModel,
  getBrand,
  getVendor,
  getGateway,
  getAnthropicProxy,
  getModel,
  getAllBrands,
  getAllVendors,
  getAllGateways,
  getAllAnthropicProxies,
  getAllModels,
  getCatalogForGateway,
  getCatalogForVendor,
  filterAvailableCatalogEntries,
  getCatalogEntriesForRoute,
  getModelsForBrand,
  getModelsForGateway,
  getModelsForVendor,
  getBrandsForVendor,
  validateIntegrationRegistry,
  _clearRegistryForTesting,
}

export {
  getRouteDefaultBaseUrl,
  getRouteDefaultModel,
  getRouteDescriptor,
  getRouteLabel,
  getTransportKindForRoute,
  resolveActiveRouteIdFromEnv,
  resolveRouteCredentialValue,
  resolveRouteIdFromBaseUrl,
} from './routeMetadata.js'
