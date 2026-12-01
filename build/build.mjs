import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, readdirSync, existsSync, rmSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const HOST_EXTERNAL = ['@deepseek-ai/*', 'zod']
const CORE_ALIAS = {
  '@dsh-omp/tree-core': join(root, 'packages', 'tree-core', 'src', 'index.ts'),
  '@dsh-omp/tree-core/host': join(root, 'packages', 'tree-core', 'src', 'host.ts'),
}
const CLIENT_EXTERNAL = ['react', 'react-dom', 'react/jsx-runtime', 'react-dom/client', 'zod']

const names = readdirSync(join(root, 'packages'))
names.sort((left, right) => (left === 'tree-core' ? -1 : right === 'tree-core' ? 1 : 0))
for (const name of names) {
  const dir = join(root, 'packages', name)
  const manifestPath = join(dir, 'package.json')
  if (!existsSync(manifestPath)) continue
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  const lib = join(dir, 'lib')
  mkdirSync(lib, { recursive: true })

  const hostEntry = join(dir, 'src', 'index.ts')
  if (existsSync(hostEntry)) {
    await build({
      entryPoints: [hostEntry],
      bundle: true,
      format: 'esm',
      platform: 'node',
      target: 'es2022',
      external: HOST_EXTERNAL,
      alias: CORE_ALIAS,
      minify: false,
      keepNames: true,
      outfile: join(lib, 'index.js'),
      logLevel: 'warning',
    })
  }

  const clientEntry = join(dir, 'src', 'client', 'index.tsx')
  if (existsSync(clientEntry)) {
    const workRoot = join(tmpdir(), 'dsh-omp-bundle')
    mkdirSync(workRoot, { recursive: true })
    const work = mkdtempSync(join(workRoot, 'client-'))
    const body = join(work, 'client.body.cjs')
    await build({
      entryPoints: [clientEntry],
      bundle: true,
      format: 'cjs',
      platform: 'browser',
      jsx: 'automatic',
      loader: { '.css': 'local-css' },
      external: CLIENT_EXTERNAL,
      alias: CORE_ALIAS,
      minify: true,
      outfile: body,
      logLevel: 'warning',
    })
    const cssPath = body.replace(/\.cjs$/u, '.css')
    const css = existsSync(cssPath) ? readFileSync(cssPath, 'utf8') : ''
    const wrapped = [
      'window.__ModuleLoader__.load({',
      `\tid: ${JSON.stringify(manifest.name)},`,
      '\tfactory: (require) => {',
      '\t\tvar module = { exports: {} };',
      '\t\tvar exports = module.exports;',
      readFileSync(body, 'utf8'),
      '\t\treturn module.exports;',
      '\t},',
      `\tmeta: () => ({ stylesheets: { 'src/client/panel.module.css': { text: () => ${JSON.stringify(css)} } } }),`,
      '});',
    ].join('\n')
    writeFileSync(join(lib, 'client.js'), wrapped)
    rmSync(work, { recursive: true, force: true })
  }
  console.log(`built ${name}`)
}
