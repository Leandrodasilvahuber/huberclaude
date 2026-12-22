import { describeLatestRelease } from '../utils/latestRelease.js'
import { gracefulShutdown } from '../utils/gracefulShutdown.js'
import { writeToStdout } from '../utils/process.js'

export async function update(): Promise<void> {
  const { ok, text } = await describeLatestRelease()
  writeToStdout(`${text}\n`)
  await gracefulShutdown(ok ? 0 : 1)
}
