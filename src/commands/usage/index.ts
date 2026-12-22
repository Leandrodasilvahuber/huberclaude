import type { Command } from '../../commands.js'

export default {
  type: 'local-jsx',
  name: 'usage',
  description: 'Show OpenRouter balance and spend',
  load: () => import('./usage.js'),
} satisfies Command
