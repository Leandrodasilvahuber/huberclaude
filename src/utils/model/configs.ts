import type { ModelName } from './model.js'

/** ID canônico de cada modelo Claude conhecido pelo cliente. */
export type LegacyProviderModelConfig = { firstParty: ModelName }

// @[MODEL LAUNCH]: Add a new CLAUDE_*_CONFIG constant here. Double check the correct model strings
// here since the pattern may change.

export const CLAUDE_3_7_SONNET_CONFIG = { firstParty: 'claude-3-7-sonnet-20250219' } as const satisfies LegacyProviderModelConfig

export const CLAUDE_3_5_V2_SONNET_CONFIG = { firstParty: 'claude-3-5-sonnet-20241022' } as const satisfies LegacyProviderModelConfig

export const CLAUDE_3_5_HAIKU_CONFIG = { firstParty: 'claude-3-5-haiku-20241022' } as const satisfies LegacyProviderModelConfig

export const CLAUDE_HAIKU_4_5_CONFIG = { firstParty: 'claude-haiku-4-5-20251001' } as const satisfies LegacyProviderModelConfig

export const CLAUDE_HAIKU_5_5_CONFIG = { firstParty: 'claude-haiku-5-5' } as const satisfies LegacyProviderModelConfig

export const CLAUDE_SONNET_4_CONFIG = { firstParty: 'claude-sonnet-4-20250514' } as const satisfies LegacyProviderModelConfig

export const CLAUDE_SONNET_4_5_CONFIG = { firstParty: 'claude-sonnet-4-5-20250929' } as const satisfies LegacyProviderModelConfig

export const CLAUDE_OPUS_4_CONFIG = { firstParty: 'claude-opus-4-20250514' } as const satisfies LegacyProviderModelConfig

export const CLAUDE_OPUS_4_1_CONFIG = { firstParty: 'claude-opus-4-1-20250805' } as const satisfies LegacyProviderModelConfig

export const CLAUDE_OPUS_4_5_CONFIG = { firstParty: 'claude-opus-4-5-20251101' } as const satisfies LegacyProviderModelConfig

export const CLAUDE_OPUS_4_6_CONFIG = { firstParty: 'claude-opus-4-6' } as const satisfies LegacyProviderModelConfig

export const CLAUDE_OPUS_4_7_CONFIG = { firstParty: 'claude-opus-4-7' } as const satisfies LegacyProviderModelConfig

export const CLAUDE_OPUS_4_8_CONFIG = { firstParty: 'claude-opus-4-8' } as const satisfies LegacyProviderModelConfig

export const CLAUDE_SONNET_4_6_CONFIG = { firstParty: 'claude-sonnet-4-6' } as const satisfies LegacyProviderModelConfig

export const CLAUDE_FABLE_5_2_CONFIG = { firstParty: 'claude-fable-5-2' } as const satisfies LegacyProviderModelConfig

export const CLAUDE_OPUS_5_5_CONFIG = { firstParty: 'claude-opus-5-5' } as const satisfies LegacyProviderModelConfig

export const CLAUDE_OPUS_5_CONFIG = { firstParty: 'claude-opus-5' } as const satisfies LegacyProviderModelConfig

export const CLAUDE_SONNET_5_5_CONFIG = { firstParty: 'claude-sonnet-5-5' } as const satisfies LegacyProviderModelConfig

export const CLAUDE_SONNET_5_CONFIG = { firstParty: 'claude-sonnet-5' } as const satisfies LegacyProviderModelConfig

// @[MODEL LAUNCH]: Register the new config here.
export const LEGACY_PROVIDER_MODEL_CONFIGS = {
  haiku35: CLAUDE_3_5_HAIKU_CONFIG,
  haiku45: CLAUDE_HAIKU_4_5_CONFIG,
  haiku55: CLAUDE_HAIKU_5_5_CONFIG,
  sonnet35: CLAUDE_3_5_V2_SONNET_CONFIG,
  sonnet37: CLAUDE_3_7_SONNET_CONFIG,
  sonnet40: CLAUDE_SONNET_4_CONFIG,
  sonnet45: CLAUDE_SONNET_4_5_CONFIG,
  sonnet46: CLAUDE_SONNET_4_6_CONFIG,
  opus40: CLAUDE_OPUS_4_CONFIG,
  opus41: CLAUDE_OPUS_4_1_CONFIG,
  opus45: CLAUDE_OPUS_4_5_CONFIG,
  opus46: CLAUDE_OPUS_4_6_CONFIG,
  opus47: CLAUDE_OPUS_4_7_CONFIG,
  opus48: CLAUDE_OPUS_4_8_CONFIG,
  fable52: CLAUDE_FABLE_5_2_CONFIG,
  opus55: CLAUDE_OPUS_5_5_CONFIG,
  opus5: CLAUDE_OPUS_5_CONFIG,
  sonnet55: CLAUDE_SONNET_5_5_CONFIG,
  sonnet5: CLAUDE_SONNET_5_CONFIG,
} as const satisfies Record<string, LegacyProviderModelConfig>

export type ModelKey = keyof typeof LEGACY_PROVIDER_MODEL_CONFIGS

/** Union of all canonical first-party model IDs, e.g. 'claude-opus-4-6' | 'claude-sonnet-4-5-20250929' | … */
export type CanonicalModelId =
  (typeof LEGACY_PROVIDER_MODEL_CONFIGS)[ModelKey]['firstParty']

/** Runtime list of canonical model IDs — used by comprehensiveness tests. */
export const CANONICAL_MODEL_IDS = Object.values(LEGACY_PROVIDER_MODEL_CONFIGS).map(
  c => c.firstParty,
) as [CanonicalModelId, ...CanonicalModelId[]]

/** Map canonical ID → internal short key. Used to apply settings-based modelOverrides. */
export const CANONICAL_ID_TO_KEY: Record<CanonicalModelId, ModelKey> =
  Object.fromEntries(
    (
      Object.entries(LEGACY_PROVIDER_MODEL_CONFIGS) as [
        ModelKey,
        LegacyProviderModelConfig,
      ][]
    ).map(
      ([key, cfg]) => [cfg.firstParty, key],
    ),
  ) as Record<CanonicalModelId, ModelKey>
