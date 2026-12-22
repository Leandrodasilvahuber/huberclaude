import type { Command } from '../../commands.js'
import { shouldInferenceConfigCommandBeImmediate } from '../../utils/immediateCommand.js'
import { getMainLoopModel, renderModelName } from '../../utils/model/model.js'
import { OPENROUTER_LABEL } from '../../utils/openclaudeConfig.js'

export default {
  type: 'local-jsx',
  name: 'model',
  get description() {
    return `Choose a ${OPENROUTER_LABEL} model (currently ${renderModelName(getMainLoopModel())})`
  },
  argumentHint: '[model-id]',
  get immediate() {
    return shouldInferenceConfigCommandBeImmediate()
  },
  load: () => import('./model.js'),
} satisfies Command
