import { describe, expect, test } from 'bun:test'

import {
  MIN_NODE_ENGINE_RANGE,
  MIN_NODE_MAJOR,
  MIN_NODE_VERSION,
  checkSupportedNodeVersion,
} from '../nodeRuntime.js'

describe('node runtime contract', () => {
  test('matches the package engines contract', async () => {
    const packageJson = await Bun.file(
      new URL('../../../package.json', import.meta.url),
    ).json()

    expect(MIN_NODE_MAJOR).toBe(22)
    expect(MIN_NODE_VERSION).toBe('22.19.0')
    expect(MIN_NODE_ENGINE_RANGE).toBe('>=22.19.0')
    expect(packageJson.engines.node).toBe(MIN_NODE_ENGINE_RANGE)
  })

  test('accepts supported Node versions', () => {
    expect(checkSupportedNodeVersion('v22.19.0')).toEqual({
      ok: true,
      version: '22.19.0',
      major: 22,
    })
    expect(checkSupportedNodeVersion('22.19.0')).toEqual({
      ok: true,
      version: '22.19.0',
      major: 22,
    })
    expect(checkSupportedNodeVersion('26.12.1')).toEqual({
      ok: true,
      version: '26.12.1',
      major: 26,
    })
  })

  test('rejects unsupported Node versions with an actionable message', () => {
    expect(checkSupportedNodeVersion('20.11.1')).toEqual({
      ok: false,
      version: '20.11.1',
      major: 20,
      message:
        'Detected 20.11.1. HuberClaude requires Node.js >=22.19.0. Install Node 22.19.0 or newer, then reinstall/re-run HuberClaude.',
    })
  })

  test.each(['21.12.0', '22.18.9', '22.18.1', '22.19.0-rc.1'])(
    'rejects %s below the exact minimum', version => {
      expect(checkSupportedNodeVersion(version)).toEqual({
        ok: false,
        version,
        major: Number(version.split('.')[0]),
        message: `Detected ${version}. HuberClaude requires Node.js >=22.19.0. Install Node 22.19.0 or newer, then reinstall/re-run HuberClaude.`,
      })
    },
  )

  test.each(['22.19.0', '22.19.1', '22.20.0', '26.0.0', '26.12.1'])(
    'accepts %s at or above the exact minimum', version => {
      expect(checkSupportedNodeVersion(version)).toEqual({
        ok: true,
        version,
        major: Number(version.split('.')[0]),
      })
    },
  )

  test('rejects malformed Node versions with the same required minimum', () => {
    expect(checkSupportedNodeVersion('nightly')).toEqual({
      ok: false,
      version: 'nightly',
      major: null,
      message:
        'Could not parse Node.js version: nightly. HuberClaude requires Node.js >=22.19.0.',
    })
  })
})
