import { createCombinedAbortSignal } from './combinedAbortSignal.js'
import { gte } from './semver.js'
import {
  normalizePublicVersion,
  publicBuildVersion,
  RELEASES_API_URL,
  RELEASES_URL,
} from './version.js'

const FETCH_TIMEOUT_MS = 10_000

type GitHubRelease = {
  tag_name?: unknown
  assets?: Array<{ name?: unknown; browser_download_url?: unknown }>
}

/**
 * Compara a versão instalada com a última release publicada no GitHub.
 * O HuberClaude é distribuído como .deb: aqui só se informa o que baixar,
 * nada é instalado sozinho.
 */
export async function describeLatestRelease(
  currentVersion: string = publicBuildVersion,
): Promise<{ ok: boolean; text: string }> {
  const { signal, cleanup } = createCombinedAbortSignal(undefined, {
    timeoutMs: FETCH_TIMEOUT_MS,
  })
  try {
    const response = await fetch(`${RELEASES_API_URL}/latest`, { signal })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const release = (await response.json()) as GitHubRelease
    if (typeof release.tag_name !== 'string') {
      throw new Error('resposta sem versão')
    }
    const latest = normalizePublicVersion(release.tag_name)
    if (gte(currentVersion, latest)) {
      return {
        ok: true,
        text: `HuberClaude ${currentVersion} já é a versão mais recente.`,
      }
    }
    const deb = release.assets?.find(
      asset => typeof asset.name === 'string' && asset.name.endsWith('.deb'),
    )
    const url =
      typeof deb?.browser_download_url === 'string'
        ? deb.browser_download_url
        : `${RELEASES_URL}/latest`
    return {
      ok: true,
      text: `Nova versão disponível: ${currentVersion} → ${latest}\nBaixe e instale o pacote: ${url}`,
    }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    return {
      ok: false,
      text: `Não foi possível consultar a última versão (${reason}). Veja ${RELEASES_URL}`,
    }
  } finally {
    cleanup()
  }
}
