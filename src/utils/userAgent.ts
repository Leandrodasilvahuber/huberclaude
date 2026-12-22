/** User-Agent do HuberClaude, sem dependências. */
export function getOpenClaudeUserAgent(): string {
  try {
    // Keep macro properties in a direct expression so Bun substitutes them in
    // shipped bundles. The fallback supports unbundled unit-test execution.
    return `huberclaude/${MACRO.DISPLAY_VERSION ?? MACRO.VERSION}`
  } catch {
    return 'huberclaude/0.0.0'
  }
}
