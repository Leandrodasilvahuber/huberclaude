/** Cobrança extra só existe em assinatura Claude; no OpenRouter nunca se aplica. */
export function isBilledAsExtraUsage(
  _model: string | null,
  _isFastMode: boolean,
  _isOpus1mMerged: boolean,
): boolean {
  return false
}
