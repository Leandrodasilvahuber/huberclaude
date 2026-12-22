/** Suporte a `--model`: aponta a variável do modelo para o valor recebido. */

import { parseModelFlagValue } from './cliArgs.js'

/** Valor de `--model`, ou null se a opção não foi usada. */
export function parseModelFlag(args: string[]): string | null {
  return parseModelFlagValue(args) ?? null
}

export function applyModelFlagFromArgs(args: string[]): void {
  const model = parseModelFlag(args)
  if (model) process.env.OPENAI_MODEL = model
}
