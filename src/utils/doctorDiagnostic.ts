import { readFile } from 'fs/promises'
import { join } from 'path'
import { getPlatform } from './platform.js'
import { SandboxManager } from './sandbox/sandbox-adapter.js'
import { getManagedFilePath } from './settings/managedPath.js'
import { CUSTOMIZATION_SURFACES } from './settings/types.js'
import { jsonParse } from './slowOperations.js'

/**
 * O schema descarta em silêncio valores desconhecidos de
 * strictPluginOnlyCustomization; aqui o arquivo bruto é lido para avisar quem
 * administra as configurações.
 */
async function detectManagedSettingsWarnings(): Promise<string[]> {
  try {
    const parsed: unknown = jsonParse(
      await readFile(
        join(getManagedFilePath(), 'managed-settings.json'),
        'utf-8',
      ),
    )
    const field =
      parsed && typeof parsed === 'object'
        ? (parsed as Record<string, unknown>).strictPluginOnlyCustomization
        : undefined
    if (field === undefined || typeof field === 'boolean') return []
    if (!Array.isArray(field)) {
      return [
        `managed-settings.json: strictPluginOnlyCustomization has an invalid value (expected true or an array, got ${typeof field})`,
      ]
    }
    const unknown = field.filter(
      x =>
        typeof x === 'string' &&
        !(CUSTOMIZATION_SURFACES as readonly string[]).includes(x),
    )
    if (unknown.length === 0) return []
    return [
      `managed-settings.json: strictPluginOnlyCustomization has ${unknown.length} value(s) this client doesn't recognize: ${unknown.map(String).join(', ')}`,
    ]
  } catch {
    // Sem arquivo ou JSON inválido: quem avisa é o carregador de configurações.
    return []
  }
}

function detectLinuxGlobPatternWarnings(): string[] {
  if (getPlatform() !== 'linux') return []
  return SandboxManager.getLinuxGlobPatternWarnings().length > 0
    ? [
        'Glob patterns in sandbox permission rules are not fully supported on Linux',
      ]
    : []
}

/** Avisos de configuração mostrados no /status. */
export async function getConfigurationWarnings(): Promise<string[]> {
  return [
    ...(await detectManagedSettingsWarnings()),
    ...detectLinuxGlobPatternWarnings(),
  ]
}
