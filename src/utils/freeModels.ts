import {
  DEFAULT_OPENROUTER_BASE_URL,
  getOpenRouterConfig,
  OPENROUTER_LABEL,
  resolveOpenRouterApiKey,
  saveOpenRouterConfig,
  type MelhorModelo,
} from './openclaudeConfig.js'
import { createCombinedAbortSignal } from './combinedAbortSignal.js'

export type { MelhorModelo }

const TOTAL_TESTADOS = 8

const FETCH_TIMEOUT_MS = 15_000

function toPerMillion(value: unknown): number | null {
  const n = typeof value === 'string' ? Number(value) : value
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) return null
  return n * 1_000_000
}

function parseModels(payload: unknown): { id: string; promptPrice: number | null; completionPrice: number | null }[] {
  const data =
    payload && typeof payload === 'object' && 'data' in payload
      ? (payload as { data: unknown }).data
      : null
  if (!Array.isArray(data)) return []
  const out: { id: string; promptPrice: number | null; completionPrice: number | null }[] = []
  for (const raw of data) {
    if (!raw || typeof raw !== 'object') continue
    const entry = raw as Record<string, unknown>
    const id = typeof entry.id === 'string' ? entry.id.trim() : ''
    if (!id) continue
    const pricing =
      entry.pricing && typeof entry.pricing === 'object'
        ? (entry.pricing as Record<string, unknown>)
        : {}
    out.push({
      id,
      promptPrice: toPerMillion(pricing.prompt),
      completionPrice: toPerMillion(pricing.completion),
    })
  }
  return out
}

/** Busca os modelos no endpoint /models do OpenRouter. */
export async function fetchProviderModels(
  baseUrl: string,
  apiKey: string,
): Promise<{ id: string; promptPrice: number | null; completionPrice: number | null }[]> {
  const { signal, cleanup } = createCombinedAbortSignal(undefined, {
    timeoutMs: FETCH_TIMEOUT_MS,
  })
  try {
    const response = await fetch(`${baseUrl}/models`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal,
    })
    if (!response.ok) return []
    try {
      return parseModels(await response.json())
    } catch {
      return []
    }
  } finally {
    cleanup()
  }
}

/** Testa se um modelo responde a uma requisição de conclusão mínima. */
export async function testarModelo(
  baseUrl: string,
  apiKey: string,
  model: string,
): Promise<boolean> {
  const { signal, cleanup } = createCombinedAbortSignal(undefined, {
    timeoutMs: FETCH_TIMEOUT_MS,
  })
  try {
    try {
      const response = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          messages: [{ role: 'user', content: 'hi' }],
          max_tokens: 1,
          stream: false,
        }),
        signal,
      })
      return response.ok
    } catch {
      return false
    }
  } finally {
    cleanup()
  }
}

/** Ordena modelos do mais capaz para o menos capaz (heurística de nome). */
const pesos: Record<string, number> = {
  // Modelos grandes/mais capazes primeiro
  'opus': 100,
  'sonnet': 90,
  'haiku': 80,
  'deepseek-reasoner': 95,
  'deepseek-chat': 85,
  'glm-5': 80,
  'glm-4.7': 75,
  'glm-4.6': 70,
  'glm-4.5': 65,
  'qwen3-coder': 60,
  'qwen3': 55,
  'qwen2.5': 50,
  'kimi': 45,
}

export function ordenarPorCapacidade(
  modelos: { id: string; promptPrice: number | null; completionPrice: number | null }[],
): string[] {
  const id = (m: string) => m.toLowerCase()
  return [...modelos].sort((a, b) => {
    const pa = pesoPara(id(a.id))
    const pb = pesoPara(id(b.id))
    if (pa !== pb) return pb - pa
    return a.id.localeCompare(b.id)
  }).map(m => m.id)
}

function pesoPara(id: string): number {
  for (const [chave, peso] of Object.entries(pesos)) {
    if (id.includes(chave)) return peso
  }
  return 0
}

/** Filtra apenas os modelos com preço 0/0. */
export function filtrarGratis(
  modelos: { id: string; promptPrice: number | null; completionPrice: number | null }[],
): string[] {
  return modelos
    .filter(m => m.promptPrice === 0 && m.completionPrice === 0)
    .map(m => m.id)
}

/** Lista salva por /melhores-atualizar e lida por /melhores. */
export function readMelhores(): MelhorModelo[] {
  return getOpenRouterConfig().melhores ?? []
}

/** Busca e testa os modelos grátis do OpenRouter e salva a lista /melhores. */
export async function atualizarMelhores(): Promise<{
  linhas: string[]
  lista: MelhorModelo[]
}> {
  const apiKey = resolveOpenRouterApiKey()
  if (!apiKey) throw new Error('sem chave do OpenRouter; configure com /login')
  const baseUrl = (
    getOpenRouterConfig().baseUrl?.trim() || DEFAULT_OPENROUTER_BASE_URL
  ).replace(/\/+$/, '')
  const gratis = filtrarGratis(await fetchProviderModels(baseUrl, apiKey))
  const top = ordenarPorCapacidade(
    gratis.map(id => ({ id, promptPrice: 0, completionPrice: 0 })),
  ).slice(0, TOTAL_TESTADOS)
  const resultados = await Promise.all(
    top.map(model => testarModelo(baseUrl, apiKey, model)),
  )
  const lista = top.filter((_, i) => resultados[i]).map(model => ({ model }))
  const falhos = top.filter((_, i) => !resultados[i])
  // Falha geral (rede, cota) não apaga a lista que já funcionava.
  if (lista.length > 0) saveOpenRouterConfig({ melhores: lista })
  const linhas = [
    `${OPENROUTER_LABEL}: ${
      lista.length
        ? lista.map(item => item.model).join(', ')
        : gratis.length
          ? 'nenhum respondeu; lista anterior mantida'
          : 'nenhum modelo grátis encontrado; lista anterior mantida'
    }`,
    ...(falhos.length ? [`  indisponíveis: ${falhos.join(', ')}`] : []),
  ]
  return { linhas, lista }
}
