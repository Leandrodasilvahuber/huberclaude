import { afterEach, describe, expect, mock, test } from 'bun:test'
import { describeLatestRelease } from '../latestRelease.js'

const originalFetch = globalThis.fetch

function respondWith(response: () => Response): void {
  globalThis.fetch = mock(async () => response()) as unknown as typeof fetch
}

afterEach(() => {
  globalThis.fetch = originalFetch
})

describe('describeLatestRelease', () => {
  test('avisa quando já está atualizado', async () => {
    respondWith(() => Response.json({ tag_name: 'v0.33.0' }))
    const result = await describeLatestRelease('0.33.0')
    expect(result.ok).toBe(true)
    expect(result.text).toContain('já é a versão mais recente')
  })

  test('aponta o .deb da nova versão', async () => {
    respondWith(() =>
      Response.json({
        tag_name: 'v0.34.0',
        assets: [
          { name: 'notas.txt', browser_download_url: 'https://x/notas.txt' },
          { name: 'h_0.34.0.deb', browser_download_url: 'https://x/h.deb' },
        ],
      }),
    )
    const result = await describeLatestRelease('0.33.0')
    expect(result.ok).toBe(true)
    expect(result.text).toContain('0.33.0 → 0.34.0')
    expect(result.text).toContain('https://x/h.deb')
  })

  test('informa a falha da consulta', async () => {
    respondWith(() => new Response('', { status: 503 }))
    const result = await describeLatestRelease('0.33.0')
    expect(result.ok).toBe(false)
    expect(result.text).toContain('HTTP 503')
  })
})
