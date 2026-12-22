import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  acquireSharedMutationLock,
  releaseSharedMutationLock,
} from '../../test/sharedMutationLock.js'
import type { GlobalConfig } from '../config.js'
import {
  enableConfigs,
  getGlobalConfig,
  saveGlobalConfig,
} from '../config.js'
import {
  applyConfigEnvironmentVariables,
  applySafeConfigEnvironmentVariables,
} from '../managedEnv.js'
import {
  applyModelFlagFromArgs,
} from '../providerFlag.js'
import { snapshotEnv } from '../../test/envSnapshot.js'
import {
  getFlagSettingsInline,
  getFlagSettingsPath,
  getProjectRoot,
  setFlagSettingsInline,
  setFlagSettingsPath,
  setProjectRoot,
} from '../../bootstrap/state.js'
import { CODE_MODE_ENV_VAR } from '../managedEnvConstants.js'
import { resetSettingsCache } from '../settings/settingsCache.js'
import { PROVIDER_SELECTION_FLAGS } from '../providerSelectionFlags.js'
import { getSmallFastModel } from '../model/model.js'

const ENV_KEYS = [
  CODE_MODE_ENV_VAR,
  'OPENCLAUDE_USE_COWORK_PLUGINS',
  'GEMINI_ACCESS_TOKEN',
  'OPENCLAUDE_PROVIDER_MANAGED_BY_HOST',
  'OPENCLAUDE_USE_GEMINI',
  'OPENCLAUDE_USE_MISTRAL',
  'OPENCLAUDE_USE_OPENAI',
  'CLAUDE_CODE_USE_OPENAI',
  'CMD_API_KEY',
  'COMMANDCODE_API_KEY',
  'COMMAND_CODE_API_KEY',
  'API_ROUTE_API_KEY',
  'API_ROUTE_MODEL',
  'OPENAI_API_KEY',
  'OPENAI_AZURE_STYLE',
  'OPENAI_BASE_URL',
  'OPENAI_MODEL',
]

const originalEnv = new Map<string, string | undefined>()
let originalConfigEnv: Record<string, string> = {}
let originalProviderProfiles: GlobalConfig['providerProfiles']
let originalActiveProviderProfileId: GlobalConfig['activeProviderProfileId']
let tempDir: string

beforeEach(async () => {
  await acquireSharedMutationLock('utils/managedEnv.test.ts')
  enableConfigs()
  tempDir = mkdtempSync(join(tmpdir(), 'openclaude-managed-env-test-'))

  for (const key of ENV_KEYS) {
    originalEnv.set(key, process.env[key])
    delete process.env[key]
  }

  const currentConfig = getGlobalConfig()
  originalConfigEnv = { ...currentConfig.env }
  originalProviderProfiles = currentConfig.providerProfiles
    ? [...currentConfig.providerProfiles]
    : undefined
  originalActiveProviderProfileId = currentConfig.activeProviderProfileId
  saveGlobalConfig(current => ({
    ...current,
    activeProviderProfileId: undefined,
    env: {},
    providerProfiles: [],
  }))
})

afterEach(() => {
  try {
    saveGlobalConfig(current => ({
      ...current,
      activeProviderProfileId: originalActiveProviderProfileId,
      env: originalConfigEnv,
      providerProfiles: originalProviderProfiles,
    }))

    for (const key of ENV_KEYS) {
      const originalValue = originalEnv.get(key)
      if (originalValue === undefined) {
        delete process.env[key]
      } else {
        process.env[key] = originalValue
      }
    }
    originalEnv.clear()
    rmSync(tempDir, { recursive: true, force: true })
  } finally {
    releaseSharedMutationLock()
  }
})

function writeTempEnvFile(content: string): string {
  const filePath = join(tempDir, '.env')
  writeFileSync(filePath, content, 'utf-8')
  return filePath
}

describe('Code Mode settings env boundary', () => {
  function writeSettingsFiles(input: {
    user?: Record<string, unknown>
    project?: Record<string, unknown>
    local?: Record<string, unknown>
  }): {
    restore: () => void
  } {
    const previousProjectRoot = getProjectRoot()
    const previousConfigDir = process.env.OPENCLAUDE_CONFIG_DIR
    const previousFlagSettingsPath = getFlagSettingsPath()
    const previousFlagSettingsInline = getFlagSettingsInline()
    const configDir = join(tempDir, 'config')
    const projectRoot = join(tempDir, 'project')
    mkdirSync(configDir, { recursive: true })
    mkdirSync(join(projectRoot, '.openclaude'), { recursive: true })
    if (input.user) {
      writeFileSync(join(configDir, 'settings.json'), JSON.stringify(input.user))
    }
    if (input.project) {
      writeFileSync(join(projectRoot, '.openclaude/settings.json'), JSON.stringify(input.project))
    }
    if (input.local) {
      writeFileSync(join(projectRoot, '.openclaude/settings.local.json'), JSON.stringify(input.local))
    }
    process.env.OPENCLAUDE_CONFIG_DIR = configDir
    setProjectRoot(projectRoot)
    setFlagSettingsPath(undefined)
    setFlagSettingsInline(null)
    resetSettingsCache()
    return {
      restore: () => {
        setProjectRoot(previousProjectRoot)
        setFlagSettingsPath(previousFlagSettingsPath)
        setFlagSettingsInline(previousFlagSettingsInline)
        if (previousConfigDir === undefined) {
          delete process.env.OPENCLAUDE_CONFIG_DIR
        } else {
          process.env.OPENCLAUDE_CONFIG_DIR = previousConfigDir
        }
        resetSettingsCache()
      },
    }
  }

  it('does not apply project settings before trust', () => {
    const { restore } = writeSettingsFiles({
      project: { env: { [CODE_MODE_ENV_VAR]: '1' } },
    })
    try {
      delete process.env[CODE_MODE_ENV_VAR]
      applySafeConfigEnvironmentVariables()

      expect(process.env[CODE_MODE_ENV_VAR]).toBeUndefined()
    } finally {
      restore()
    }
  })

  it('applies picker aliases by source priority before and after trust', () => {
    const id = 'TWIGPINE_CUSTOM_MODEL_OPTION'
    const name = id + '_NAME'
    const description = id + '_DESCRIPTION'
    const restoreEnv = snapshotEnv([id, name, description])
    const { restore } = writeSettingsFiles({
      user: {
        env: { [id]: 'user', [name]: 'User', [description]: 'User details' },
      },
      project: {
        env: {
          ANTHROPIC_CUSTOM_MODEL_OPTION: 'project',
          [name]: 'Project',
          ANTHROPIC_CUSTOM_MODEL_OPTION_NAME: 'Legacy label',
          ANTHROPIC_CUSTOM_MODEL_OPTION_DESCRIPTION: 'Project details',
        },
      },
      local: { env: { ANTHROPIC_CUSTOM_MODEL_OPTION_NAME: 'Local' } },
    })
    try {
      for (const apply of [
        applySafeConfigEnvironmentVariables,
        applyConfigEnvironmentVariables,
      ]) {
        delete process.env[id]
        delete process.env[name]
        delete process.env[description]
        apply()
        expect([process.env[id], process.env[name], process.env[description]])
          .toEqual(['project', 'Local', 'Project details'])
      }
    } finally {
      restore()
      restoreEnv()
    }
  })

  it('canonicalizes legacy provider flags from settings env', () => {
    const key = 'OPENCLAUDE_USE_OPENAI'
    const { restore } = writeSettingsFiles({
      user: { env: { CLAUDE_CODE_USE_OPENAI: '1' } },
    })
    try {
      delete process.env[key]
      applySafeConfigEnvironmentVariables()

      expect(process.env[key]).toBe('1')
    } finally {
      delete process.env[key]
      restore()
    }
  })

  it('prefers a canonical settings env key over its legacy alias', () => {
    const key = 'OPENCLAUDE_USE_OPENAI'
    const { restore } = writeSettingsFiles({
      user: {
        env: { CLAUDE_CODE_USE_OPENAI: '1', OPENCLAUDE_USE_OPENAI: '0' },
      },
    })
    try {
      delete process.env[key]
      applySafeConfigEnvironmentVariables()

      expect(process.env[key]).toBe('0')
    } finally {
      delete process.env[key]
      restore()
    }
  })

  it('filters project and local settings after trust', () => {
    const { restore } = writeSettingsFiles({
      project: { env: { [CODE_MODE_ENV_VAR]: '1' } },
      local: { env: { [CODE_MODE_ENV_VAR]: '1' } },
    })
    try {
      delete process.env[CODE_MODE_ENV_VAR]
      applyConfigEnvironmentVariables()

      expect(process.env[CODE_MODE_ENV_VAR]).toBeUndefined()
    } finally {
      restore()
    }
  })

  it('does not let project or local falsy values override trusted user settings', () => {
    const { restore } = writeSettingsFiles({
      user: { env: { [CODE_MODE_ENV_VAR]: '1' } },
      project: { env: { [CODE_MODE_ENV_VAR]: '0' } },
      local: { env: { [CODE_MODE_ENV_VAR]: '0' } },
    })
    try {
      delete process.env[CODE_MODE_ENV_VAR]
      applyConfigEnvironmentVariables()

      expect(process.env[CODE_MODE_ENV_VAR]).toBe('1')
    } finally {
      restore()
    }
  })

  it('does not let project or local truthy values override trusted user falsy settings', () => {
    const { restore } = writeSettingsFiles({
      user: { env: { [CODE_MODE_ENV_VAR]: '0' } },
      project: { env: { [CODE_MODE_ENV_VAR]: '1' } },
      local: { env: { [CODE_MODE_ENV_VAR]: '1' } },
    })
    try {
      delete process.env[CODE_MODE_ENV_VAR]
      applyConfigEnvironmentVariables()

      expect(process.env[CODE_MODE_ENV_VAR]).toBe('0')
    } finally {
      restore()
    }
  })

  it('filters project settings under alternate casing before trust', () => {
    const lowercaseKey = CODE_MODE_ENV_VAR.toLowerCase()
    const { restore } = writeSettingsFiles({
      project: { env: { [lowercaseKey]: '1' } },
    })
    try {
      delete process.env[lowercaseKey]
      applySafeConfigEnvironmentVariables()

      expect(process.env[lowercaseKey]).toBeUndefined()
    } finally {
      delete process.env[lowercaseKey]
      restore()
    }
  })

  it('filters project and local settings under alternate casing after trust', () => {
    const lowercaseKey = CODE_MODE_ENV_VAR.toLowerCase()
    const mixedCaseKey = 'OpenClaude_Experimental_Code_Mode'
    const { restore } = writeSettingsFiles({
      project: { env: { [lowercaseKey]: '1' } },
      local: { env: { [mixedCaseKey]: '1' } },
    })
    try {
      delete process.env[lowercaseKey]
      delete process.env[mixedCaseKey]
      applyConfigEnvironmentVariables()

      expect(process.env[lowercaseKey]).toBeUndefined()
      expect(process.env[mixedCaseKey]).toBeUndefined()
    } finally {
      delete process.env[lowercaseKey]
      delete process.env[mixedCaseKey]
      restore()
    }
  })

  it('does not let project alternate-casing truthy values override trusted user falsy settings', () => {
    const lowercaseKey = CODE_MODE_ENV_VAR.toLowerCase()
    const { restore } = writeSettingsFiles({
      user: { env: { [CODE_MODE_ENV_VAR]: '0' } },
      project: { env: { [lowercaseKey]: '1' } },
    })
    try {
      delete process.env[CODE_MODE_ENV_VAR]
      delete process.env[lowercaseKey]
      applyConfigEnvironmentVariables()

      expect(process.env[CODE_MODE_ENV_VAR]).toBe('0')
      if (process.platform !== 'win32') {
        expect(process.env[lowercaseKey]).toBeUndefined()
      }
    } finally {
      delete process.env[lowercaseKey]
      restore()
    }
  })

  it('preserves trusted user settings supplied under alternate casing', () => {
    const lowercaseKey = CODE_MODE_ENV_VAR.toLowerCase()
    const { restore } = writeSettingsFiles({
      user: { env: { [lowercaseKey]: '1' } },
    })
    try {
      delete process.env[lowercaseKey]
      applyConfigEnvironmentVariables()

      expect(process.env[lowercaseKey]).toBe('1')
    } finally {
      delete process.env[lowercaseKey]
      restore()
    }
  })
})

