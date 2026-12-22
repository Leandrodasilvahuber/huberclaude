/**
 * Confere se o que é instalado com o pacote (`dependencies`) é exatamente o
 * que o bundle deixa de fora, com versão exata. Roda no fim do build.
 */
import { readFileSync } from 'fs'
import { CLI_EXTERNALS } from './externals.js'

const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
const deps: Record<string, string> = pkg.dependencies ?? {}
const devDeps: Record<string, string> = pkg.devDependencies ?? {}
const errors: string[] = []

for (const [name, version] of Object.entries(deps)) {
  if (!CLI_EXTERNALS.includes(name)) {
    errors.push(`${name} está em dependencies, mas o bundle já o embute`)
  }
  if (!/^\d+\.\d+\.\d+$/.test(version)) {
    errors.push(`${name} precisa de versão exata (está "${version}")`)
  }
}
for (const name of CLI_EXTERNALS) {
  if (!(name in deps) && !(name in devDeps)) {
    errors.push(`${name} é externo, mas não está no package.json`)
  }
}

if (errors.length > 0) {
  for (const error of errors) console.error(`❌ ${error}`)
  process.exit(1)
}
console.log(`✓ ${CLI_EXTERNALS.length} externos conferidos`)
