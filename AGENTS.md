# AGENTS.md

Guia para agentes de código que trabalham neste repositório.

O HüberClaude é um agente de código para terminal dedicado ao OpenRouter, fork do
[OpenClaude](https://github.com/Twigpine/openclaude). Não há suporte a nenhum outro
provedor, e ele não deve voltar em merges com o projeto original.

- Roda em Node.js `>=22.19` (o `.deb` embute o Node 22). Bun só para build e testes.
- TypeScript estrito com ESM; interface em React + Ink.
- A API é a do OpenRouter, compatível com OpenAI, em `src/services/api/openaiShim/`.
  Os tipos de `@anthropic-ai/sdk` são só o formato interno das mensagens.
- `applyOpenRouterConfigToEnv()` em `src/utils/openclaudeConfig.ts` fixa o endpoint.

## Mapa

- `src/entrypoints/cli.tsx` - entrada; `src/main.tsx` - opções e subcomandos
- `src/commands/` - comandos com barra
- `src/components/` e `src/screens/` - interface
- `src/services/` - API, MCP, compactação, LSP e afins
- `src/tools/` - ferramentas do agente
- `src/integrations/` - metadados do OpenRouter e dos modelos
- `scripts/` - build e verificação; `packaging/` - `.deb` e `.rpm`

## Validação

```bash
bun run typecheck
bun run check:static
bun run scripts/run-tests.ts --shards=8 --feature=UNATTENDED_RETRY --max-concurrency=1
```

O build troca imports que não existem por funções vazias: rode sempre o
`typecheck` antes de confiar nele. Testes ficam em `test/` ao lado do módulo.
