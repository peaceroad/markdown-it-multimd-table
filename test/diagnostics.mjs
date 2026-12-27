import assert from 'node:assert/strict'
import MarkdownIt from 'markdown-it'
import fork from '@peaceroad/markdown-it-attrs'
import upstream from 'markdown-it-attrs'
import tableEx from '@peaceroad/markdown-it-table-ex'
import strong from '@peaceroad/markdown-it-strong-ja'
import breaks from '@peaceroad/markdown-it-cjk-breaks-mod'
import multi from '../index.mjs'

const options = { headerless: true, rowspan: true, multiline: true }
const separator = '| --- | --- | --- |\n'
const header = '| A | B | C |\n' + separator
const overflow = '| x {colspan=2} | y | **extra** |'
const diagnostic = (map, count = 1) => ({ type: 'table-cell-hidden', reason: 'column-overflow', map, count })

function parser (tableDiagnostics, provider, first = false, attrsOptions) {
  const md = new MarkdownIt()
  if (first) md.use(provider, attrsOptions)
  md.use(multi, { ...options, tableDiagnostics })
  if (provider && !first) md.use(provider, attrsOptions)
  return md
}

describe('table diagnostics', function () {
  it('does not access the diagnostic field by default or when disabled', function () {
    for (const md of [new MarkdownIt().use(multi).use(fork), parser(false, upstream), parser(undefined, fork)]) {
      const env = {
        get multimdTableDiagnostics () { assert.fail('unexpected read') },
        set multimdTableDiagnostics (value) { assert.fail('unexpected write') }
      }
      assert.doesNotMatch(md.render(header + overflow, env), /extra/)
    }
  })

  it('validates the policy before registering rules', function () {
    const md = new MarkdownIt()
    for (const policy of ['warn', 1, null, {}]) {
      assert.throws(() => md.use(multi, { tableDiagnostics: policy }), /tableDiagnostics/)
    }
    assert.ok(!md.core.ruler.__rules__.some(r => r.name.startsWith('multimd_table_')))
  })

  for (const [name, provider] of [['fork', fork], ['upstream', upstream]]) {
    for (const first of [false, true]) {
      it(name + ' / attrs ' + (first ? 'first' : 'last') + ' reports only lost content, once per row', function () {
        const env = { keep: 7 }
        const md = parser(true, provider, first)
        const plain = parser(false, provider, first)
        const src = header + overflow + '\n\n| p {colspan=3} | **secret** | ![](private.png) |\n' +
          '| a {colspan=2} | b |    |\n| a {colspan=2} | b | {.flag} |\n\n\n' +
          '| A || B |\n' + separator + overflow
        const html = md.render(src, env)
        assert.equal(html, plain.render(src))
        assert.doesNotMatch(html, /extra|secret|private/)
        assert.deepEqual(env, {
          keep: 7,
          multimdTableDiagnostics: [diagnostic([2, 3]), diagnostic([4, 5], 2), diagnostic([11, 12])]
        })
        const tokens = md.parse(src, env)
        assert.deepEqual(tokens, plain.parse(src, {}))
        const hidden = tokens.find(t => t.hidden && t.type === 'td_open')
        assert.notEqual(env.multimdTableDiagnostics[0].map, hidden.map)
      })
    }

    it(name + ' respects filters, genuine blanks, unchanged markers and incomplete rows', function () {
      const env = {}
      const md = parser(true, provider)
      const valid = separator + '| d || f |\n| ^^ || h |\n| g | ^^ | h |\n| short |\n' +
        '| x {colspan=2} | y |\n| **extra** |\n| a | b | c | visible |'
      md.render(valid, env)
      assert.deepEqual(env.multimdTableDiagnostics, [])
      const filtered = parser(true, provider, false, { allowedAttributes: ['class'] })
      assert.match(filtered.render(header + overflow, env), /extra/)
      assert.deepEqual(env.multimdTableDiagnostics, [])
      const custom = parser(true, provider, true, { leftDelimiter: '[', rightDelimiter: ']' })
      custom.render(header + overflow.replace('{colspan=2}', '[colspan=2]'), env)
      assert.deepEqual(env.multimdTableDiagnostics, [diagnostic([2, 3])])
    })

    it(name + ' handles multiline content, quotes and header overflow', function () {
      const md = parser(true, provider)
      const env = {}
      const src = separator + '| r {rowspan=2} | b | c |\n| x | y |  | \\\n|    |   | **lost** |'
      assert.doesNotMatch(md.render(src, env), /lost/)
      assert.deepEqual(env.multimdTableDiagnostics, [diagnostic([2, 4])])
      md.render('> ' + (header + overflow).replaceAll('\n', '\n> '), env)
      assert.deepEqual(env.multimdTableDiagnostics, [diagnostic([2, 3])])
      const withHeader = '| A {colspan=2} | B | hidden |\n' + separator + overflow
      assert.doesNotMatch(md.render(withHeader, env), /hidden|extra/)
      assert.deepEqual(env.multimdTableDiagnostics, [diagnostic([0, 1]), diagnostic([2, 3])])
    })

    it(name + ' keeps diagnostics independent of table-ex and inline plugins', function () {
      const md = new MarkdownIt().use(tableEx, { colgroup: true, wrapper: true })
        .use(multi, { ...options, tableDiagnostics: true }).use(provider).use(strong).use(breaks)
      const env = { rendererInlineTextDiagnostics: [] }
      const src = '| | **G**: A | **G**: B |\n' + separator +
        '| **r** | 5 ||\n| **s** | b {colspan=2} | **lost** |\n{#report}'
      const html = md.render(src, env)
      assert.match(html, /<table id="report">/)
      assert.match(html, /scope="row"/)
      assert.doesNotMatch(html, /lost/)
      assert.deepEqual(env, { rendererInlineTextDiagnostics: [], multimdTableDiagnostics: [diagnostic([3, 4])] })
    })
  }

  it('uses a fresh result for each parse, including inline, disabled and absent attrs', function () {
    const md = parser(true)
    const env = {}
    assert.match(md.render(header + overflow, env), /extra/)
    assert.deepEqual(env.multimdTableDiagnostics, [])
    md.use(fork)
    md.parse(header + overflow, env)
    const first = env.multimdTableDiagnostics
    assert.deepEqual(first, [diagnostic([2, 3])])
    for (const method of ['parseInline', 'renderInline', 'render', 'parse']) {
      const previous = env.multimdTableDiagnostics
      md[method]('ordinary', env)
      assert.deepEqual(env.multimdTableDiagnostics, [])
      assert.notEqual(env.multimdTableDiagnostics, previous)
    }
    md.disable('curly_attributes')
    md.render(header + overflow, env)
    assert.deepEqual(env.multimdTableDiagnostics, [])
    assert.deepEqual(first, [diagnostic([2, 3])])
  })

  it('ignores previously hidden cells and only copies valid line numbers', function () {
    const md = parser(true, fork)
    const env = {}
    md.core.ruler.before('multimd_table_prepare_attrs', 'custom_cells', state => {
      const cells = state.tokens.filter(t => t.type === 'td_open')
      cells[2].hidden = true
      cells[5].map = null
      cells[8].map = [4, 4, 'private']
      cells[11].map = [5, 6, 'private']
    })
    md.parse(header + Array(4).fill(overflow).join('\n'), env)
    assert.deepEqual(env.multimdTableDiagnostics, [diagnostic(null), diagnostic(null), diagnostic([5, 6])])
  })

  for (const [name, provider] of [['fork', fork], ['upstream', upstream]]) {
    it(name + ' keeps block renderers out of hidden cells even with diagnostics off', function () {
      const fence = String.fromCharCode(96).repeat(3)
      for (const tableDiagnostics of [false, true]) {
        const md = new MarkdownIt({ html: true }).use(multi, { ...options, tableDiagnostics }).use(provider)
        for (const block of ['     secret', ' <div>secret</div>', fence + 'js']) {
          const env = {}
          const src = separator + '| r {rowspan=2} | b | c |\n| x | y |' + block + ' | \\\n|   |   | secret |'
          assert.doesNotMatch(md.render(src, env), /secret|<pre|<div/)
          assert.deepEqual(env.multimdTableDiagnostics, tableDiagnostics ? [diagnostic([2, 4])] : undefined)
          const visible = md.render(src.replace(' {rowspan=2}', ''), env)
          assert.match(visible, /secret/)
          assert.deepEqual(env.multimdTableDiagnostics, tableDiagnostics ? [] : undefined)
        }
      }
    })
  }

  it('reports hidden code blocks and ignores cells with only blank lines', function () {
    const md = parser(true, upstream)
    const env = {}
    const src = separator + '| a {rowspan=3} | b | c |\n' +
      '| x | y |     code | ' + String.fromCharCode(92) + '\n|   |   |    |\n' +
      '| x | y |   | ' + String.fromCharCode(92) + '\n|   |   |   |'
    const html = md.render(src, env)
    assert.doesNotMatch(html, /code/)
    assert.deepEqual(env.multimdTableDiagnostics, [diagnostic([2, 4])])
  })

  it('keeps nested parses independent', function () {
    const md = parser(true, fork)
    const outer = {}
    const inner = {}
    md.core.ruler.before('multimd_table_finish_attrs', 'nested_render', state => {
      if (state.env === outer) md.render(header + '| a | b | c |', inner)
    })
    md.render(header + overflow, outer)
    assert.deepEqual(outer.multimdTableDiagnostics, [diagnostic([2, 3])])
    assert.deepEqual(inner.multimdTableDiagnostics, [])
  })

  it('publishes all strict findings before rendering, then accepts a clean document', function () {
    const md = parser('strict', fork)
    const env = {}
    const src = header + overflow + '\n' + overflow
    let rendered = false
    md.renderer.rules.table_open = () => { rendered = true; return '<table>' }
    assert.throws(() => md.render(src, env), error => {
      assert.equal(error.name, 'TableDiagnosticError')
      assert.equal(error.code, 'ERR_TABLE_CELL_HIDDEN')
      assert.equal(error.diagnostics, env.multimdTableDiagnostics)
      assert.deepEqual(error.diagnostics, [diagnostic([2, 3]), diagnostic([3, 4])])
      assert.doesNotMatch(error.message, /extra/)
      return true
    })
    assert.equal(rendered, false)
    assert.throws(() => md.render(src), { code: 'ERR_TABLE_CELL_HIDDEN' })
    md.render(header + '| a | b | c |', env)
    assert.equal(rendered, true)
    assert.deepEqual(env.multimdTableDiagnostics, [])
  })
})
