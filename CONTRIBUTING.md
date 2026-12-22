# Contribuindo

1. Instale o Node.js 22.19 ou mais novo e o Bun da versão em `.bun-version`.
2. `bun install` e `bun run dev`.
3. Mantenha a mudança focada em um problema e inclua teste quando o comportamento mudar.

O HüberClaude é dedicado ao OpenRouter; suporte a outros provedores não entra.

## Validation

```bash
bun run typecheck      # tipos
bun run check:static   # lint, build, smoke e código morto
bun run test           # testes unitários
```
