/**
 * Regression tests for issue #402 — NODE_OPTIONS heap cap
 * Closes: Twigpine/openclaude#402 — JavaScript heap OOM during large tasks
 */

import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  mock,
  spyOn,
} from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { copyFile, mkdir, mkdtemp, readdir, rename, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Command } from '@commander-js/extra-typings'
import { applyChildProcessHeapOptions } from '../applyChildProcessHeapOptions.js'
import {
  BACKGROUND_SESSION_CLEANUP_WORKER_ENV,
  BACKGROUND_SESSION_ID_ENV,
  BACKGROUND_SESSION_LAUNCHER_PID_ENV,
} from '../../cli/bgRouting.js'
import {
  _setBackgroundSessionsRootForTesting,
  createBackgroundSession,
  recordBackgroundSessionNaturalTermination,
} from '../../cli/bgRegistry.js'
import type { ProviderOverride } from '../../services/api/agentRouting.js'
import {
  applyModelFlagFromArgs,
  parseModelFlag,
} from '../../utils/providerFlag.js'

type CliMain = typeof import('../cli.js')['main']

let runCliEntrypoint: CliMain

const mockProfileCheckpoint = mock((_checkpoint: string) => {})
const mockPsHandler = mock(async (_args: string[]) => {})
const mockLogsHandler = mock(async (_args: string[]) => {})
const mockAttachHandler = mock(async (_args: string[]) => {})
const mockKillHandler = mock(
  async (
    _args: string[],
    _options?: { retentionSettingsReady?: boolean },
  ) => {},
)
const mockWaitHandler = mock(
  async (
    _args: string[],
    _options?: { featureEnabled?: boolean },
  ): Promise<number> => 0,
)
const mockHandleBgFlag = mock(async (_args: string[]) => {})
const mockPrepareBackgroundSessionFinalizer = mock(async () => 'installed')
const mockRunBackgroundSessionCleanupWorker = mock(async () => {})
const mockLoadEnvFile = mock((_filePath: string) => ({}))
const mockParseProviderEnvFileArgs = mock((_args: string[]) => ({ paths: [] }))
const mockReapplyRememberedEnvFileValues = mock(() => {})
const mockRememberLoadedEnvFileValues = mock(
  (_values: Record<string, string>) => {},
)
const mockEnableConfigs = mock(() => {})
const mockApplySafeConfigEnvironmentVariables = mock(() => {})
const mockApplyStartupEnvFromProfile = mock(
  async (_input: {
    processEnv: NodeJS.ProcessEnv
    modelOverride?: string
    onValidationError: (message: string) => void
  }): Promise<string | null> => null,
)
const mockGetProviderValidationError = mock(
  async (_env: NodeJS.ProcessEnv) => undefined,
)
const mockEagerLoadSettingsFromArgs = mock((_args: string[]) => ({ ok: true }))
const mockResetSettingsCache = mock(() => {})
const mockResolveOutOfProcessTeammateProviderFromCliArgs = mock(
  (_args: string[], _settings: unknown): ProviderOverride | undefined =>
    undefined,
)
const mockApplyAgentProviderOverrideToEnv = mock((_override: unknown) => {})
const mockGetInitialSettings = mock(() => ({}))
const mockValidateProviderEnvForStartupOrExit = mock(async () => {})
const mockApplyModelFlagFromArgs = mock(
  (
    _args: string[],
  ): ReturnType<typeof applyModelFlagFromArgs> => undefined,
)
const mockPrintStartupScreen = mock((_model: string | undefined) => {})
const mockStartCapturingEarlyInput = mock(() => {})
const mockCliMain = mock(async () => {})

const runtimeMocks = [
  mockProfileCheckpoint,
  mockPsHandler,
  mockLogsHandler,
  mockAttachHandler,
  mockKillHandler,
  mockWaitHandler,
  mockHandleBgFlag,
  mockPrepareBackgroundSessionFinalizer,
  mockRunBackgroundSessionCleanupWorker,
  mockEnableConfigs,
  mockApplySafeConfigEnvironmentVariables,
  mockApplyStartupEnvFromProfile,
  mockEagerLoadSettingsFromArgs,
  mockResetSettingsCache,
  mockResolveOutOfProcessTeammateProviderFromCliArgs,
  mockApplyAgentProviderOverrideToEnv,
  mockGetInitialSettings,
  mockApplyModelFlagFromArgs,
  mockPrintStartupScreen,
  mockStartCapturingEarlyInput,
  mockCliMain,
]

function clearRuntimeMocks() {
  for (const fn of runtimeMocks) {
    fn.mockClear()
  }
}

describe('cli.tsx — NODE_OPTIONS --max-old-space-size (issue #402)', () => {
  const cliSource = readFileSync(new URL('../cli.tsx', import.meta.url), 'utf8')

  it('wires the child-process heap helper from the CLI entrypoint', () => {
    expect(cliSource).toContain(
      "import { applyChildProcessHeapOptions } from './applyChildProcessHeapOptions.js'",
    )
    expect(cliSource).toContain('applyChildProcessHeapOptions(process.env, process.execArgv)')
  })

  it('propagates a numeric process.execArgv heap cap to NODE_OPTIONS for subprocesses', () => {
    const env: NodeJS.ProcessEnv = {}
    applyChildProcessHeapOptions(env, ['--max-old-space-size=4096', '--expose-gc'])
    expect(env.NODE_OPTIONS).toBe('--max-old-space-size=4096')
  })

  it('does not append 8192 when process.execArgv already has a percentage heap flag', () => {
    const env: NodeJS.ProcessEnv = {}
    applyChildProcessHeapOptions(env, ['--max-old-space-size-percentage=50'])
    expect(env.NODE_OPTIONS).toBeUndefined()
  })

  it('sets --max-old-space-size=8192 when NODE_OPTIONS is not set', () => {
    const env: NodeJS.ProcessEnv = {}
    applyChildProcessHeapOptions(env)
    expect(env.NODE_OPTIONS).toBe('--max-old-space-size=8192')
  })

  it('does not override existing --max-old-space-size=4096', () => {
    const env: NodeJS.ProcessEnv = {
      NODE_OPTIONS: '--max-old-space-size=4096 --experimental-vm-modules',
    }
    applyChildProcessHeapOptions(env)
    expect(env.NODE_OPTIONS).toBe(
      '--max-old-space-size=4096 --experimental-vm-modules',
    )
  })

  it('does not override existing --max-old-space-size=8192', () => {
    const env: NodeJS.ProcessEnv = {
      NODE_OPTIONS: '--max-old-space-size=8192',
    }
    applyChildProcessHeapOptions(env)
    expect(env.NODE_OPTIONS).toBe('--max-old-space-size=8192')
  })

  it('appends --max-old-space-size when NODE_OPTIONS has other flags', () => {
    const env: NodeJS.ProcessEnv = { NODE_OPTIONS: '--inspect=9229' }
    applyChildProcessHeapOptions(env)
    expect(env.NODE_OPTIONS).toBe('--inspect=9229 --max-old-space-size=8192')
  })

  it('does not override existing --max-old-space-size-percentage=50', () => {
    const env: NodeJS.ProcessEnv = {
      NODE_OPTIONS: '--max-old-space-size-percentage=50',
    }
    applyChildProcessHeapOptions(env)
    expect(env.NODE_OPTIONS).toBe('--max-old-space-size-percentage=50')
    expect(env.NODE_OPTIONS).not.toMatch(/--max-old-space-size=\d+/)
  })

  it('uses OPENCLAUDE_NODE_MAX_OLD_SPACE_SIZE_MB when appending a heap cap', () => {
    const env: NodeJS.ProcessEnv = {
      NODE_OPTIONS: '--inspect=9229',
      OPENCLAUDE_NODE_MAX_OLD_SPACE_SIZE_MB: '2048',
    }
    applyChildProcessHeapOptions(env)
    expect(env.NODE_OPTIONS).toBe('--inspect=9229 --max-old-space-size=2048')
  })
})

describe('cli.tsx — --provider startup ordering', () => {
  const providerEnvKeys = [
    'OPENCLAUDE_USE_OPENAI',
    'OPENCLAUDE_USE_GEMINI',
    'OPENAI_API_KEY',
    'OPENAI_BASE_URL',
    'OPENAI_MODEL',
    'GEMINI_MODEL',
  ]
  const originalEnv = new Map<string, string | undefined>()
  let tempDir: string

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'openclaude-cli-env-file-test-'))
    for (const key of providerEnvKeys) {
      originalEnv.set(key, process.env[key])
      delete process.env[key]
    }
  })

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true })
    for (const key of providerEnvKeys) {
      const originalValue = originalEnv.get(key)
      if (originalValue === undefined) {
        delete process.env[key]
      } else {
        process.env[key] = originalValue
      }
    }
    originalEnv.clear()
  })

  function writeProviderEnvFile(content: string): string {
    const filePath = join(tempDir, '.env')
    writeFileSync(filePath, content, 'utf-8')
    return filePath
  }

  it('uses the effective early model for system-prompt dumps', async () => {
    const src = await Bun.file(`${import.meta.dir}/../cli.tsx`).text()
    const dumpPathIndex = src.indexOf("feature('DUMP_SYSTEM_PROMPT')")
    const promptCallIndex = src.indexOf('getSystemPrompt([], model)', dumpPathIndex)
    const dumpPath = src.slice(dumpPathIndex, promptCallIndex)

    expect(dumpPathIndex).toBeGreaterThanOrEqual(0)
    expect(promptCallIndex).toBeGreaterThan(dumpPathIndex)
    expect(dumpPath).toContain('earlyModelFlag ?? getMainLoopModel()')
    expect(dumpPath).not.toContain("args.indexOf('--model')")
  })

})

let mockGlobalConfig: { theme?: string; hasCompletedOnboarding?: boolean } = {
  theme: 'dark',
  hasCompletedOnboarding: true,
}

const mockImporters = {
  startupProfiler: async () => ({
    profileCheckpoint: mockProfileCheckpoint,
  }),
  bg: async () => ({
    psHandler: mockPsHandler,
    logsHandler: mockLogsHandler,
    attachHandler: mockAttachHandler,
    killHandler: mockKillHandler,
    waitHandler: mockWaitHandler,
    handleBgFlag: mockHandleBgFlag,
  }),
  bgFinalizer: async () => ({
    prepareBackgroundSessionFinalizer: mockPrepareBackgroundSessionFinalizer,
    runBackgroundSessionCleanupWorker: mockRunBackgroundSessionCleanupWorker,
  }),
  config: async () => ({
    enableConfigs: mockEnableConfigs,
    getGlobalConfig: () => mockGlobalConfig,
  }),
  managedEnv: async () => ({
    applySafeConfigEnvironmentVariables:
      mockApplySafeConfigEnvironmentVariables,
  }),
  providerProfile: async () => ({
    applyStartupEnvFromProfile: mockApplyStartupEnvFromProfile,
  }),
  providerFlag: async () => ({
    applyModelFlagFromArgs: mockApplyModelFlagFromArgs,
    parseModelFlag,
  }),
  flagSettings: async () => ({
    eagerLoadSettingsFromArgs: mockEagerLoadSettingsFromArgs,
  }),
  settingsCache: async () => ({
    resetSettingsCache: mockResetSettingsCache,
  }),
  agentRouting: async () => ({
    applyAgentProviderOverrideToEnv: mockApplyAgentProviderOverrideToEnv,
    resolveOutOfProcessTeammateProviderFromCliArgs:
      mockResolveOutOfProcessTeammateProviderFromCliArgs,
  }),
  settings: async () => ({
    getInitialSettings: mockGetInitialSettings,
  }),
  startupScreen: async () => ({
    printStartupScreen: mockPrintStartupScreen,
  }),
  earlyInput: async () => ({
    startCapturingEarlyInput: mockStartCapturingEarlyInput,
  }),
  main: async () => ({
    main: mockCliMain,
  }),
}

describe('cli.tsx — background routing behavior', () => {
  const bgOptions = {
    bgSessionsEnabled: true,
    importers: mockImporters,
  } as unknown as Parameters<CliMain>[1]
  const originalAutoRunGuard =
    process.env.OPENCLAUDE_DISABLE_CLI_ENTRYPOINT_AUTO_RUN
  const savedArgv = [...process.argv]

  beforeAll(async () => {
    process.env.OPENCLAUDE_DISABLE_CLI_ENTRYPOINT_AUTO_RUN = '1'

    const entrypoint = await import('../cli.js')
    runCliEntrypoint = entrypoint.main
  })

  afterAll(() => {
    if (originalAutoRunGuard === undefined) {
      delete process.env.OPENCLAUDE_DISABLE_CLI_ENTRYPOINT_AUTO_RUN
    } else {
      process.env.OPENCLAUDE_DISABLE_CLI_ENTRYPOINT_AUTO_RUN =
        originalAutoRunGuard
    }
  })

  beforeEach(() => {
    clearRuntimeMocks()
  })

  afterEach(() => {
    process.argv = [...savedArgv]
  })

  it('dispatches background management commands before startup work', async () => {
    const cases: Array<[string, typeof mockPsHandler, string[]]> = [
      ['ps', mockPsHandler, ['--json']],
      ['logs', mockLogsHandler, ['session-1', '-f']],
      ['attach', mockAttachHandler, ['session-1']],
      ['kill', mockKillHandler, ['session-1']],
    ]

    for (const [command, handler, tail] of cases) {
      clearRuntimeMocks()

      await runCliEntrypoint([command, ...tail], bgOptions)

      if (command === 'kill') {
        expect(mockKillHandler.mock.calls).toEqual([
          [tail, { retentionSettingsReady: true }],
        ])
      } else {
        expect(handler.mock.calls).toEqual([[tail]])
      }
      expect(mockParseProviderEnvFileArgs).not.toHaveBeenCalled()
      expect(mockHandleBgFlag).not.toHaveBeenCalled()
      expect(mockEnableConfigs).toHaveBeenCalledTimes(
        command === 'kill' ? 1 : 0,
      )
      expect(mockEagerLoadSettingsFromArgs).toHaveBeenCalledTimes(
        command === 'kill' ? 1 : 0,
      )
      expect(mockValidateProviderEnvForStartupOrExit).not.toHaveBeenCalled()
      expect(mockCliMain).not.toHaveBeenCalled()
    }
  })

  it('dispatches wait through the local background fast path instead of startup', async () => {
    // Regression for #2162: `wait` must not fall through to ordinary startup.
    await runCliEntrypoint(['wait', 'session-1', '--timeout', '30s'], bgOptions)

    expect(mockWaitHandler.mock.calls).toEqual([
      [['session-1', '--timeout', '30s'], { featureEnabled: true }],
    ])
    expect(mockParseProviderEnvFileArgs).not.toHaveBeenCalled()
    expect(mockHandleBgFlag).not.toHaveBeenCalled()
    expect(mockValidateProviderEnvForStartupOrExit).not.toHaveBeenCalled()
    expect(mockCliMain).not.toHaveBeenCalled()
  })

  it.each([130, 143])('exits directly with wait interruption code %i on Windows', async code => {
    const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform')!
    const exited = new Error('process.exit')
    const exit = spyOn(process, 'exit').mockImplementation(() => { throw exited })
    const kill = spyOn(process, 'kill').mockImplementation(() => {
      throw new Error('must not self-signal on Windows')
    })
    mockWaitHandler.mockResolvedValueOnce(code)
    try {
      Object.defineProperty(process, 'platform', { ...originalPlatform, value: 'win32' })
      await expect(runCliEntrypoint(['wait', 'session-1'], bgOptions)).rejects.toBe(exited)
      expect(exit).toHaveBeenCalledWith(code)
      expect(kill).not.toHaveBeenCalled()
    } finally {
      Object.defineProperty(process, 'platform', originalPlatform)
      exit.mockRestore()
      kill.mockRestore()
    }
  })

  it('recognizes wait when background sessions are disabled instead of starting up', async () => {
    const disabledOptions = {
      bgSessionsEnabled: false,
      importers: mockImporters,
    } as unknown as Parameters<CliMain>[1]

    await runCliEntrypoint(['wait', 'session-1'], disabledOptions)

    expect(mockWaitHandler.mock.calls).toEqual([
      [['session-1'], { featureEnabled: false }],
    ])
    expect(mockPsHandler).not.toHaveBeenCalled()
    expect(mockCliMain).not.toHaveBeenCalled()
    expect(mockValidateProviderEnvForStartupOrExit).not.toHaveBeenCalled()
  })

  it('keeps kill reachable when retention settings cannot be loaded', async () => {
    mockEagerLoadSettingsFromArgs.mockImplementationOnce(() => ({
      ok: false,
      message: 'missing retention settings',
    }))

    await runCliEntrypoint(
      ['kill', 'session-1', '--settings', 'missing.json'],
      bgOptions,
    )

    expect(mockKillHandler).toHaveBeenCalledWith(
      ['session-1', '--settings', 'missing.json'],
      { retentionSettingsReady: false },
    )
    expect(mockValidateProviderEnvForStartupOrExit).not.toHaveBeenCalled()
  })

  it('establishes background finalizer ownership before any command path', async () => {
    process.env[BACKGROUND_SESSION_ID_ENV] = 'bg-entrypoint'
    mockPrepareBackgroundSessionFinalizer.mockImplementationOnce(async () => {
      throw new Error('finalizer ownership not ready')
    })
    try {
      await expect(runCliEntrypoint(['ps'], bgOptions)).rejects.toThrow(
        'finalizer ownership not ready',
      )
    } finally {
      delete process.env[BACKGROUND_SESSION_ID_ENV]
    }

    expect(mockPrepareBackgroundSessionFinalizer).toHaveBeenCalledTimes(1)
    expect(mockPsHandler).not.toHaveBeenCalled()
    expect(mockEnableConfigs).not.toHaveBeenCalled()
  })

  it('runs an internal cleanup worker before any command path', async () => {
    process.env[BACKGROUND_SESSION_CLEANUP_WORKER_ENV] = '1'
    try {
      await runCliEntrypoint(['ps'], bgOptions)
    } finally {
      delete process.env[BACKGROUND_SESSION_CLEANUP_WORKER_ENV]
    }

    expect(mockRunBackgroundSessionCleanupWorker).toHaveBeenCalledTimes(1)
    expect(mockPrepareBackgroundSessionFinalizer).not.toHaveBeenCalled()
    expect(mockPsHandler).not.toHaveBeenCalled()
    expect(mockEnableConfigs).toHaveBeenCalledTimes(1)
    expect(mockResetSettingsCache).toHaveBeenCalledTimes(1)
    expect(mockEagerLoadSettingsFromArgs.mock.calls).toEqual([[['ps']]])
    expect(mockRunBackgroundSessionCleanupWorker).toHaveBeenCalledWith({
      reloadSettings: expect.any(Function),
    })
    const workerOptions = (
      mockRunBackgroundSessionCleanupWorker.mock.calls as unknown as Array<
        [{ reloadSettings?: () => boolean }]
      >
    )[0]?.[0]
    expect(workerOptions?.reloadSettings?.()).toBe(true)
    expect(mockResetSettingsCache).toHaveBeenCalledTimes(2)
    expect(mockEagerLoadSettingsFromArgs.mock.calls).toEqual([
      [['ps']],
      [['ps']],
    ])
  })

  it('routes partial background metadata through the finalizer before dispatch', async () => {
    process.env[BACKGROUND_SESSION_LAUNCHER_PID_ENV] = '123'
    try {
      await runCliEntrypoint(['ps'], bgOptions)
    } finally {
      delete process.env[BACKGROUND_SESSION_LAUNCHER_PID_ENV]
    }

    expect(mockPrepareBackgroundSessionFinalizer).toHaveBeenCalledTimes(1)
    expect(mockPsHandler).toHaveBeenCalledTimes(1)
  })

  it('keeps management commands on the management path even with --bg arguments', async () => {
    const cases: Array<[string, typeof mockPsHandler]> = [
      ['ps', mockPsHandler],
      ['logs', mockLogsHandler],
      ['attach', mockAttachHandler],
      ['kill', mockKillHandler],
    ]

    for (const [command, handler] of cases) {
      clearRuntimeMocks()

      await runCliEntrypoint([command, '--bg', 'session-1'], bgOptions)

      const tail = ['--bg', 'session-1']
      if (command === 'kill') {
        expect(mockKillHandler.mock.calls).toEqual([
          [tail, { retentionSettingsReady: true }],
        ])
      } else {
        expect(handler.mock.calls).toEqual([[tail]])
      }
      expect(mockParseProviderEnvFileArgs).not.toHaveBeenCalled()
      expect(mockHandleBgFlag).not.toHaveBeenCalled()
      expect(mockEnableConfigs).toHaveBeenCalledTimes(
        command === 'kill' ? 1 : 0,
      )
      expect(mockEagerLoadSettingsFromArgs).toHaveBeenCalledTimes(
        command === 'kill' ? 1 : 0,
      )
      expect(mockValidateProviderEnvForStartupOrExit).not.toHaveBeenCalled()
      expect(mockCliMain).not.toHaveBeenCalled()
    }
  })

  it('does not treat a spaced root model value as a nested command path', async () => {
    const args = ['--model', 'aimlapi', 'topup']

    await runCliEntrypoint(args, bgOptions)

    expect(mockApplyModelFlagFromArgs).toHaveBeenCalledWith(args)
  })

  it('does not treat a required root option value as a nested command path', async () => {
    const args = [
      '--name',
      'aimlapi',
      'topup',
      '--model',
      'deepseek/deepseek-v4-flash',
    ]

    await runCliEntrypoint(args, bgOptions)

    expect(mockApplyModelFlagFromArgs).toHaveBeenCalledWith(args)
  })

  it('does not treat --model after a real end-of-options marker as a root model', async () => {
    const args = [
      '--system-prompt',
      'hello',
      '--',
      '--model',
      'deepseek/deepseek-v4-flash',
    ]

    await runCliEntrypoint(args, bgOptions)

    expect(
      mockApplyStartupEnvFromProfile.mock.calls[0]?.[0].modelOverride,
    ).toBeUndefined()
    expect(mockApplyModelFlagFromArgs).not.toHaveBeenCalled()
  })

  it('preserves a teammate provider override resolved from an inline model alias', async () => {
    const providerOverride = {
      model: 'actual-provider-model',
      baseURL: 'https://provider.example/v1',
      apiKey: 'provider-key',
    }
    mockResolveOutOfProcessTeammateProviderFromCliArgs.mockReturnValueOnce(
      providerOverride,
    )

    await runCliEntrypoint(
      ['--agent-name=worker-a', '--team-name=review', '--model=route-alias'],
      bgOptions,
    )

    expect(mockApplyAgentProviderOverrideToEnv).toHaveBeenCalledWith(
      providerOverride,
    )
    expect(mockApplyModelFlagFromArgs).not.toHaveBeenCalled()
  })

})

describe('Node 24 premature exit regression (issue #1678)', () => {
  it('cli.tsx uses top-level await for main() to prevent premature exit', async () => {
    const src = await Bun.file(`${import.meta.dir}/../cli.tsx`).text()
    expect(src).toMatch(/await main\(\)/)
    expect(src).not.toMatch(/^\s*void main\(\)/m)
  })

  describe('built CLI wait with FIFO registry paths (#2497)', () => {
    // A FIFO at a metadata or terminal-fact path must not stall the read:
    // `open` on a FIFO blocks until a writer appears. The wait-path
    // readers open registry files with O_NONBLOCK and refuse non-regular
    // files, so the FIFO reports as unreadable metadata (exit 4) instead
    // of leaving the waiter behind a pending read — under Node the old
    // stall also hung the timeout exit itself, because process.exit()
    // waits for the blocked libuv threadpool worker. These tests spawn
    // the real launcher under Node and assert the child process itself
    // exits promptly. The in-process wait tests inject unresolved
    // promises for the signal-during-a-pending-read cases, which have no
    // filesystem request retaining the event loop and cannot prove the
    // executable stops.
    // mkfifo is Unix-only.
    if (process.platform === 'win32') return

    const WAIT_SESSION_ID = 'bg-wait-fifo1'
    let buildDir: string

    beforeAll(async () => {
      const repoRoot = resolve(import.meta.dir, "../../..")
      buildDir = await mkdtemp(join(tmpdir(), 'openclaude-startup-test-'))
      // Build current source privately, as in commanderCompatibility.test.ts.
      // Unit tests must not depend on a missing or stale repository dist bundle.
      for (const directory of ['src', 'scripts', 'node_modules']) {
        await symlink(join(repoRoot, directory), join(buildDir, directory), 'junction')
      }
      for (const file of ['package.json', 'tsconfig.json']) {
        await copyFile(join(repoRoot, file), join(buildDir, file))
      }
      // Stage the real launcher next to the private build so `bin/openclaude`
      // resolves dist/cli.mjs from this buildDir, not the repo's dist bundle.
      await mkdir(join(buildDir, 'bin'), { recursive: true })
      for (const entry of await readdir(join(repoRoot, 'bin'))) {
        await copyFile(join(repoRoot, 'bin', entry), join(buildDir, 'bin', entry))
      }
      const build = Bun.spawn([process.execPath, 'run', 'scripts/build.ts'], {
        cwd: buildDir,
        env: { ...process.env, NODE_ENV: 'production' },
        stdin: 'ignore',
        stdout: 'pipe',
        stderr: 'pipe',
        timeout: 120_000,
      })
      const [exitCode, stdout, stderr] = await Promise.all([
        build.exited,
        new Response(build.stdout).text(),
        new Response(build.stderr).text(),
      ])
      if (exitCode !== 0) {
        throw new Error(`CLI build failed (${exitCode}):\n${stdout}\n${stderr}`)
      }
    }, 130_000) // Leave time beyond the build deadline for output and cleanup.

    afterAll(async () => {
      if (buildDir) await rm(buildDir, { recursive: true, force: true })
    })

    type WaitFixture = {
      root: string
      configDir: string
      registryRoot: string
      sleeper: ReturnType<typeof Bun.spawn>
    }

    async function setupWaitFixture(): Promise<WaitFixture> {
      const root = await mkdtemp(join(tmpdir(), 'openclaude-wait-fifo-'))
      const configDir = join(root, 'config')
      const registryRoot = join(configDir, 'bg-sessions')
      await mkdir(join(registryRoot, 'terminal'), { recursive: true })
      _setBackgroundSessionsRootForTesting(registryRoot)
      const sleeper = Bun.spawn(['sleep', '300'], {
        stdin: 'ignore',
        stdout: 'ignore',
        stderr: 'ignore',
      })
      await createBackgroundSession({
        id: WAIT_SESSION_ID,
        pid: sleeper.pid,
        cwd: root,
        command: ['sleep', '300'],
        sessionId: `sess-${WAIT_SESSION_ID}`,
      })
      return { root, configDir, registryRoot, sleeper }
    }

    async function teardownWaitFixture(fixture: WaitFixture): Promise<void> {
      _setBackgroundSessionsRootForTesting(undefined)
      fixture.sleeper.kill('SIGKILL')
      await fixture.sleeper.exited
      await rm(fixture.root, { recursive: true, force: true })
    }

    // Atomic FIFO placement: build the FIFO beside the target, then rename
    // over it, so no poll can observe the path as missing mid-swap.
    async function replaceWithFifo(path: string): Promise<void> {
      const tmp = `${path}.fifo-tmp`
      const made = Bun.spawnSync(['mkfifo', tmp])
      if (made.exitCode !== 0) {
        throw new Error(
          `mkfifo ${tmp} failed: ${made.stderr.toString()}`,
        )
      }
      await rename(tmp, path)
    }

    function spawnWaiter(fixture: WaitFixture) {
      return Bun.spawn(
        [
          'node',
          join(buildDir, 'bin', 'openclaude'),
          'wait',
          WAIT_SESSION_ID,
          '--json',
        ],
        {
          env: {
            PATH: process.env.PATH ?? '',
            HOME: fixture.root,
            TMPDIR: fixture.root,
            TMP: fixture.root,
            TEMP: fixture.root,
            OPENCLAUDE_CONFIG_DIR: fixture.configDir,
            OPENCLAUDE_DISABLE_TELEMETRY: '1',
            // Share one compile cache across the wait children so only the
            // first pays the cold-cache startup cost.
            NODE_COMPILE_CACHE: join(buildDir, 'node-compile-cache'),
          },
          stdin: 'ignore',
          stdout: 'pipe',
          stderr: 'pipe',
        },
      )
    }

    type WaiterProc = ReturnType<typeof spawnWaiter>

    async function readChildOutput(proc: WaiterProc) {
      const [stdout, stderr] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
      ])
      return { stdout, stderr }
    }

    // Asserts the child process itself exits with the expected code within
    // the timeout — not just that waitHandler returns or sets exitCode.
    // Bun reports a signal death as 128 + the signal number, so a waiter
    // killed by SIGINT/SIGTERM resolves 130/143, the same values as
    // process.exit(130/143).
    async function expectWaiterExit(
      proc: WaiterProc,
      expectedCode: number,
      timeoutMs = 15_000,
    ): Promise<{ stdout: string; stderr: string }> {
      // The watchdog timer is cleared in the finally, so it cannot leak
      // past the test (maintainer review 5948202472 on #2497).
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        const outcome = await Promise.race([
          proc.exited.then(code => ({ code, timedOut: false as const })),
          new Promise<{ code: null; timedOut: true }>(resolve => {
            timer = setTimeout(
              () => resolve({ code: null, timedOut: true }),
              timeoutMs,
            )
          }),
        ])
        if (outcome.timedOut) {
          proc.kill('SIGKILL')
          await proc.exited
          const output = await readChildOutput(proc)
          throw new Error(
            `waiter did not exit within ${timeoutMs}ms ` +
              `(stdout: ${JSON.stringify(output.stdout)}, ` +
              `stderr: ${JSON.stringify(output.stderr)})`,
          )
        }
        expect(outcome.code).toBe(expectedCode)
        return await readChildOutput(proc)
      } finally {
        if (timer !== undefined) clearTimeout(timer)
      }
    }

    function expectObservationErrorJson(
      output: { stdout: string; stderr: string },
      id: string | null,
    ): void {
      // One output only: a single JSON line on stdout, nothing on stderr.
      expect(output.stderr).toBe('')
      const lines = output.stdout.trim().split('\n')
      expect(lines).toHaveLength(1)
      const result = JSON.parse(lines[0]!) as Record<string, unknown>
      expect(result.waitResult).toBe('observation_error')
      expect(result.error).toBe('metadata_unreadable')
      expect(result.id).toBe(id)
    }

    const sleep = (ms: number) =>
      new Promise<void>(resolve => setTimeout(resolve, ms))

    it('exits 4 promptly under Node when the metadata path is a FIFO', async () => {
      const fixture = await setupWaitFixture()
      try {
        await replaceWithFifo(
          join(fixture.registryRoot, 'sessions', `${WAIT_SESSION_ID}.json`),
        )
        const proc = spawnWaiter(fixture)
        const output = await expectWaiterExit(proc, 4)
        expectObservationErrorJson(output, null)
      } finally {
        await teardownWaitFixture(fixture)
      }
    }, 90_000)

    it('exits 4 promptly under Node when a terminal-fact path is a FIFO', async () => {
      const fixture = await setupWaitFixture()
      try {
        await replaceWithFifo(
          join(
            fixture.registryRoot,
            'terminal',
            `${WAIT_SESSION_ID}.natural.json`,
          ),
        )
        const proc = spawnWaiter(fixture)
        const output = await expectWaiterExit(proc, 4)
        expectObservationErrorJson(output, null)
      } finally {
        await teardownWaitFixture(fixture)
      }
    }, 90_000)

    it('exits 4 promptly under Node when the pinned metadata path becomes a FIFO', async () => {
      const fixture = await setupWaitFixture()
      try {
        const proc = spawnWaiter(fixture)
        // Let the waiter start, pin, and finish its first polls before
        // swapping the metadata for a FIFO: polls run every 500 ms, so a
        // swap 12 s after spawn lands during a pinned read. The
        // observation-error JSON names the pinned id, proving the FIFO
        // was hit after pinning rather than during selector resolution.
        await sleep(12_000)
        await replaceWithFifo(
          join(fixture.registryRoot, 'sessions', `${WAIT_SESSION_ID}.json`),
        )
        const output = await expectWaiterExit(proc, 4)
        expectObservationErrorJson(output, WAIT_SESSION_ID)
      } finally {
        await teardownWaitFixture(fixture)
      }
    }, 90_000)

    it('exits 0 for a terminal session with regular files', async () => {
      const fixture = await setupWaitFixture()
      try {
        await recordBackgroundSessionNaturalTermination(
          WAIT_SESSION_ID,
          { exitCode: 0 },
          { ownerPid: fixture.sleeper.pid },
        )
        const proc = spawnWaiter(fixture)
        const output = await expectWaiterExit(proc, 0, 25_000)
        expect(output.stderr).toBe('')
        const lines = output.stdout.trim().split('\n')
        expect(lines).toHaveLength(1)
        const result = JSON.parse(lines[0]!) as Record<string, unknown>
        expect(result.waitResult).toBe('terminal')
        expect(result.status).toBe('exited')
        expect(result.exitCode).toBe(0)
        expect(result.id).toBe(WAIT_SESSION_ID)
      } finally {
        await teardownWaitFixture(fixture)
      }
    }, 90_000)
  })
})

describe('cli.tsx — --yolo alias (PR #1939)', () => {
  const options = {
    importers: mockImporters,
  } as unknown as Parameters<CliMain>[1]
  const originalAutoRunGuard =
    process.env.OPENCLAUDE_DISABLE_CLI_ENTRYPOINT_AUTO_RUN
  const savedArgv = [...process.argv]

  beforeAll(async () => {
    process.env.OPENCLAUDE_DISABLE_CLI_ENTRYPOINT_AUTO_RUN = '1'
    const entrypoint = await import('../cli.js')
    runCliEntrypoint = entrypoint.main
  })

  afterAll(() => {
    if (originalAutoRunGuard === undefined) {
      delete process.env.OPENCLAUDE_DISABLE_CLI_ENTRYPOINT_AUTO_RUN
    } else {
      process.env.OPENCLAUDE_DISABLE_CLI_ENTRYPOINT_AUTO_RUN =
        originalAutoRunGuard
    }
  })

  beforeEach(() => {
    clearRuntimeMocks()
  })

  afterEach(() => {
    process.argv = [...savedArgv]
  })

  // Mirrors the registration in main.tsx. commander derives the option's
  // attribute from the LAST long flag, so both spellings set the same
  // dangerouslySkipPermissions key — the whole reason a native alias works.
  const buildProgram = () =>
    new Command()
      .option(
        '--yolo, --dangerously-skip-permissions',
        'bypass',
        () => true,
      )
      .allowExcessArguments()
      .exitOverride()

  it('commander resolves --yolo to dangerouslySkipPermissions', () => {
    expect(
      buildProgram().parse(['node', 'x', '--yolo']).opts()
        .dangerouslySkipPermissions,
    ).toBe(true)
    expect(
      buildProgram().parse(['node', 'x', '--dangerously-skip-permissions']).opts()
        .dangerouslySkipPermissions,
    ).toBe(true)
    expect(
      buildProgram().parse(['node', 'x']).opts().dangerouslySkipPermissions,
    ).toBeUndefined()
  })

  it('passes args through to cliMain verbatim — no per-token --yolo rewrite', async () => {
    // Regression guard for the six correctness bugs the old pre-parse argv
    // rewrite caused: --yolo must reach commander untouched, whatever position
    // it sits in (after a value flag, after `--`, or on a subcommand), so
    // commander — not a hand-rolled scanner — resolves it.
    const cases = [
      ['--yolo', '-p', 'hi'],
      ['--system-prompt', '--yolo'],
      ['-p', '--', '--yolo'],
      ['mcp', 'add', '--yolo', 'srv', 'cmd'],
    ]
    for (const argv of cases) {
      clearRuntimeMocks()
      process.argv = ['node', 'openclaude', ...argv]
      let argvSeenByCliMain: string[] | undefined
      mockCliMain.mockImplementationOnce(async () => {
        argvSeenByCliMain = [...process.argv]
      })

      await runCliEntrypoint(argv, options)

      expect(argvSeenByCliMain).toEqual(['node', 'openclaude', ...argv])
    }
  })

  it('does not mutate the host process.argv (no leak of a caller args array)', async () => {
    // main() must not push an explicit args array into the process-global argv:
    // cliMain reads the real process.argv, and leaking a caller's args (e.g. a
    // bypass flag) into it would corrupt an overlapping call or the host.
    const hostArgv = ['node', 'openclaude', 'host-arg']
    process.argv = [...hostArgv]
    await runCliEntrypoint(['--yolo', '-p', 'hi'], options)
    expect(process.argv).toEqual(hostArgv)
  })

})
