import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const rootDir = dirname(dirname(fileURLToPath(import.meta.url)))
const distDir = join(rootDir, 'dist')
const hadDist = existsSync(distDir)
const tempDir = mkdtempSync(join(tmpdir(), 'markdown-it-multimd-table-'))
const packDir = join(tempDir, 'pack')
const consumerDir = join(tempDir, 'consumer')
const npmCli = process.env.npm_execpath

if (!npmCli) {
  throw new Error('Run this test through npm so npm_execpath is available')
}

function runNpm (args, cwd, capture = false) {
  return execFileSync(process.execPath, [npmCli, ...args], {
    cwd,
    encoding: capture ? 'utf8' : undefined,
    stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit'
  })
}

function runNode (script, cwd) {
  execFileSync(process.execPath, [script], { cwd, stdio: 'inherit' })
}

mkdirSync(packDir)
mkdirSync(consumerDir)

try {
  const packOutput = runNpm([
    'pack',
    '--ignore-scripts=false',
    '--json',
    '--pack-destination',
    packDir
  ], rootDir, true)
  const packResult = JSON.parse(packOutput)
  const packed = Array.isArray(packResult) ? packResult[0] : Object.values(packResult)[0]
  const packedFiles = packed.files.map(function (file) { return file.path }).sort()
  const expectedFiles = [
    'LICENSE',
    'README.md',
    'dist/index.cjs.js',
    'dist/markdown-it-multimd-table.js',
    'dist/markdown-it-multimd-table.min.js',
    'docs/p7d.md',
    'index.d.ts',
    'index.mjs',
    'lib/attrs.mjs',
    'lib/dfa.mjs',
    'lib/diagnostics.mjs',
    'lib/table.mjs',
    'package.json'
  ].sort()
  assert.deepEqual(packedFiles, expectedFiles)

  const tarballPath = join(packDir, packed.filename).replaceAll('\\', '/')
  const packageName = packed.name
  writeFileSync(join(consumerDir, 'package.json'), JSON.stringify({
    private: true,
    type: 'module',
    dependencies: {
      [packageName]: `file:${tarballPath}`,
      '@peaceroad/markdown-it-table-ex': '0.4.0',
      'markdown-it': '15.2.1',
      'markdown-it-attrs': '5.0.1',
      typescript: '7.1.2'
    }
  }, null, 2))

  writeFileSync(join(consumerDir, 'esm-smoke.mjs'), `
import assert from 'node:assert/strict'
import MarkdownIt from 'markdown-it'
import multimdTable from '${packageName}'
import tableEx from '@peaceroad/markdown-it-table-ex'
import attrs from 'markdown-it-attrs'

const source = [
  '| Col | Col | ' + String.fromCharCode(92),
  '| 1 | 2 |',
  '| ---: | :---|',
  '|1|2| ' + String.fromCharCode(92),
  '|3|4|',
  '| ^^ |6|'
].join('\\n')
const html = new MarkdownIt()
  .use(multimdTable, { multiline: true, rowspan: true })
  .use(tableEx, { colgroup: true })
  .render(source)

assert.match(html, /<\\/thead>\\n<tbody>/)
const merged = new MarkdownIt().use(tableEx).use(multimdTable).use(attrs)
  .render('| A | B | C |\\n| - | - | - |\\n| e | 5 ||')
assert.ok(merged.includes('<td colspan="2">5</td>'))
console.log('ESM, table-ex and upstream attrs smoke test passed')
`.trimStart())

  writeFileSync(join(consumerDir, 'cjs-smoke.cjs'), `
const assert = require('node:assert/strict')
const MarkdownIt = require('markdown-it')
const multimdTable = require('${packageName}')

const html = new MarkdownIt().use(multimdTable).render('A | B\\n--- | ---\\n1 | 2')
assert.match(html, /<table>/)
const env = {}
const noHead = new MarkdownIt().use(require('markdown-it-attrs'))
  .use(multimdTable, { headerless: true, tableDiagnostics: true })
  .render('| - | - | - |\\n| a {colspan=2} | b | **extra** |', env)
assert.deepEqual(env.multimdTableDiagnostics, [
  { type: 'table-cell-hidden', reason: 'column-overflow', map: [1, 2], count: 1 }
])
assert.ok(noHead.includes('<td colspan="2">a</td>'))
assert.ok(!noHead.includes('extra'))
console.log('CommonJS and upstream attrs smoke test passed')
`.trimStart())

  writeFileSync(join(consumerDir, 'type-smoke.mts'), `
import MarkdownIt from 'markdown-it'
import multimdTable from '${packageName}'

const env: { multimdTableDiagnostics?: multimdTable.TableDiagnostic[] } = {}
new MarkdownIt().use(multimdTable, { multiline: true, rowspan: true, tableDiagnostics: true }).render('x', env)
`.trimStart())

  writeFileSync(join(consumerDir, 'type-smoke.cts'), `
import MarkdownIt = require('markdown-it')
import multimdTable = require('${packageName}')

new MarkdownIt().use(multimdTable, { headerless: true, tableDiagnostics: 'strict' })
// @ts-expect-error only boolean or 'strict' is supported
multimdTable(new MarkdownIt(), { tableDiagnostics: 'warn' })
`.trimStart())

  writeFileSync(join(consumerDir, 'tsconfig.json'), JSON.stringify({
    compilerOptions: {
      esModuleInterop: true,
      module: 'NodeNext',
      moduleResolution: 'NodeNext',
      noEmit: true,
      strict: true
    },
    include: ['type-smoke.mts', 'type-smoke.cts']
  }, null, 2))

  runNpm(['install', '--ignore-scripts', '--no-audit', '--no-fund'], consumerDir)
  runNode('esm-smoke.mjs', consumerDir)
  runNode('cjs-smoke.cjs', consumerDir)
  runNode(join('node_modules', 'typescript', 'bin', 'tsc'), consumerDir)
  console.log('TypeScript smoke test passed')
} finally {
  rmSync(tempDir, { recursive: true, force: true })
  if (!hadDist) {
    rmSync(distDir, { recursive: true, force: true })
  }
}
