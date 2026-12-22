import type { Command } from '../../types/command.js'

const update = {
  type: 'local',
  name: 'update',
  description: 'Check for a newer HuberClaude release',
  supportsNonInteractive: true,
  load: () => import('./update.js'),
} satisfies Command

export default update
