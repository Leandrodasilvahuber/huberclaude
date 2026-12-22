// Critical system constants extracted to break circular dependencies

import { PRODUCT_DISPLAY_NAME } from './product.js'

const DEFAULT_PREFIX =
  `You are ${PRODUCT_DISPLAY_NAME}, an open-source coding agent and CLI.`

/** Usado por splitSysPromptPrefix para reconhecer o bloco pelo conteúdo. */
export const CLI_SYSPROMPT_PREFIXES: ReadonlySet<string> = new Set([
  DEFAULT_PREFIX,
])

export function getCLISyspromptPrefix(): string {
  return DEFAULT_PREFIX
}
