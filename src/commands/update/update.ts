import type { LocalCommandResult } from '../../types/command.js'
import { describeLatestRelease } from '../../utils/latestRelease.js'

export async function call(): Promise<LocalCommandResult> {
  return { type: 'text', value: (await describeLatestRelease()).text }
}
