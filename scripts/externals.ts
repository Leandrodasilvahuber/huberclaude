/** Pacotes que ficam fora de dist/cli.mjs e são resolvidos em node_modules. */
export const CLI_EXTERNALS: string[] = [
  // Módulo nativo, opcional: só a leitura de imagens usa.
  'sharp',
  // Traz um binário por plataforma e resolve o caminho por __dirname.
  '@vscode/ripgrep',
  '@orama/orama',
  '@orama/plugin-data-persistence',
  // Arquivos .wasm resolvidos por require.resolve em tempo de execução.
  'web-tree-sitter',
  'tree-sitter-wasms',
]
