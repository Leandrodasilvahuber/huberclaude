/**
 * HTTP utility constants and helpers
 */

import { getOpenClaudeUserAgent } from './userAgent.js'

const PROJECT_URL = 'https://github.com/Leandrodasilvahuber/huberclaude'

/** User-Agent das requisições de modelo e dos servidores MCP. */
export function getUserAgent(): string {
  const entrypoint = process.env.OPENCLAUDE_ENTRYPOINT
  return `${getOpenClaudeUserAgent()}${entrypoint ? ` (${entrypoint})` : ''}`
}

/** User-Agent do WebFetch, com o endereço do projeto para quem administra o site. */
export function getWebFetchUserAgent(): string {
  return `${getOpenClaudeUserAgent()} (+${PROJECT_URL})`
}
