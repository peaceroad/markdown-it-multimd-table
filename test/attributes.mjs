import assert from 'node:assert/strict'
import MarkdownIt from 'markdown-it'
import tableEx from '@peaceroad/markdown-it-table-ex'
import fork from '@peaceroad/markdown-it-attrs'
import upstream from 'markdown-it-attrs'
import strong from '@peaceroad/markdown-it-strong-ja'
import breaks from '@peaceroad/markdown-it-cjk-breaks-mod'
import multi from '../index.mjs'

const separator = '| --- | --- | --- |\n'
const header = '| | A | B |\n' + separator
const options = { headerless: true, multiline: true, rowspan: true, multibody: true }

function setup (order, errors, breakOptions) {
  const md = new MarkdownIt()
  for (const plugin of order) {
    if (plugin === multi) md.use(multi, options)
    else if (plugin === breaks) md.use(plugin, breakOptions)
    else if (plugin === fork || plugin === upstream) {
      md.use(plugin, { errorHandler: (error, pattern) => errors.push({ error, pattern }) })
    } else if (plugin) md.use(plugin)
  }
  return md
}

describe('delegated table attributes', function () {
  for (const [name, provider] of [['none', null], ['peaceroad', fork], ['upstream', upstream]]) {
    for (const [label, order] of [
      ['parser first', [multi, provider]],
      ['attrs first', [provider, multi]],
      ['cgm', [tableEx, multi, provider, strong, breaks]],
      ['parser before table-ex', [multi, tableEx, provider, strong, breaks]]
    ]) {
      it(name + ' / ' + label, function () {
        const errors = []
        const md = setup(order, errors)
        const src = header + '| e | 5 ||\n\n| x {colspan=2} | y | **extra** |'
        let before
        function record (state) {
          before = state.tokens.filter(t => t.type === 'td_open').map(t => [t.hidden, t.attrGet('colspan')])
        }
        md.core.ruler.before(provider ? 'curly_attributes' : 'linkify', 'observe_cells', record)
        const tokens = md.parse(src, {})
        assert.deepEqual(before, [[false, null], [false, 2], [false, null], [false, null], [false, null]])
        const html = md.renderer.render(tokens, md.options, {})
        assert.ok(html.includes('<td colspan="2">5</td>'))
        assert.equal(html.includes('<strong>extra</strong>'), !provider)
        const extra = tokens.find(t => t.type === 'inline' && t.content === '**extra**')
        assert.equal(extra.hidden, !!provider)
        if (provider) assert.deepEqual(extra.children, [])

        const noHead = md.render(separator + '| a {colspan=2} | b | **extra** |')
        assert.doesNotMatch(noHead, /<thead>/)
        assert.equal(noHead.includes('<strong>extra</strong>'), !provider)
        assert.equal(noHead.includes('<td colspan="2">a</td>'), !!provider)

        const quoted = md.render(header + '| 27" monitor {.wide} | a | b |')
        assert.match(quoted, /27&quot; monitor/)
        assert.equal(quoted.includes('<td class="wide">'), !!provider)

        const mixed = md.render(header + '| a {rowspan=2} | 5 ||\n| x | y | **extra** |')
        assert.ok(mixed.includes('<td colspan="2">5</td>'))
        assert.equal(mixed.includes('<strong>extra</strong>'), !provider)
        assert.match(mixed, /<td>x<\/td>\n<td>y<\/td>/)
        assert.deepEqual(errors, [])
      })
    }
  }

  for (const [name, provider] of [['none', null], ['peaceroad', fork], ['upstream', upstream]]) {
    it(name + ' keeps matrix detection aligned with the accepted rectangle', function () {
      const errors = []
      const md = setup([tableEx, multi, provider, strong, breaks], errors)
      const src = header + '| **d** || f |\n'
      const valid = md.render(src + '| ^^ || h |')
      assert.match(valid, /<th colspan="2" rowspan="2" scope="row">d<\/th>/)
      assert.match(valid, /<tr>\n<td>h<\/td>\n<\/tr>/)

      const conflict = md.render(src + '| ^^ | **g** | h |')
      assert.doesNotMatch(conflict, /rowspan|scope="row"/)
      assert.match(conflict, /<td colspan="2"><strong>d<\/strong><\/td>/)
      assert.match(conflict, /<td>\^\^<\/td>\n<td><strong>g<\/strong><\/td>\n<td>h<\/td>/)
      assert.deepEqual(errors, [])
    })
  }

  for (const [name, provider] of [['peaceroad', fork], ['upstream', upstream]]) {
    for (const order of [[multi, provider], [provider, multi]]) {
      it(name + ' resolves markers by accepted spans with ' + (order[0] === multi ? 'parser' : 'attrs') + ' first', function () {
        const errors = []
        const md = setup(order, errors)
        const top = separator + '| d {colspan=2} | f | **extra** |\n'
        const tokens = md.parse(top + '| ^^ || ^^ |\n| ^^ || h |', {})
        const html = md.renderer.render(tokens, md.options, {})
        assert.match(html, /<td colspan="2" rowspan="3">d<\/td>\n<td rowspan="2">f<\/td>/)
        assert.doesNotMatch(html, /extra|\^\^/)
        assert.equal(tokens.filter(t => t.type === 'td_open' && !t.hidden).length, 3)
        assert.equal(tokens.some(t => t.type === 'inline' && t.content === '^^'), false)

        for (const row of ['| ^^ | **g** | h |', '| **g** | ^^ | h |']) {
          const conflict = md.render(top + row)
          assert.doesNotMatch(conflict, /rowspan|extra/)
          assert.match(conflict, /<td colspan="2">d<\/td>/)
          assert.match(conflict, /<td>\^\^<\/td>/)
          assert.match(conflict, /<td><strong>g<\/strong><\/td>/)
          assert.match(conflict, /<td>h<\/td>/)
        }
        const shifted = md.render(separator + '| a {rowspan=2} | b | c |\n| ^^ | x | **extra** |\n| d | ^^ | z |')
        assert.match(shifted, /<td rowspan="2">a<\/td>\n<td rowspan="3">b<\/td>\n<td>c<\/td>/)
        assert.doesNotMatch(shifted, /extra|\^\^/)
        assert.match(shifted, /<td>d<\/td>\n<td>z<\/td>/)
        assert.deepEqual(errors, [])
      })
    }
  }

  for (const [name, provider] of [['peaceroad', fork], ['upstream', upstream]]) {
    it(name + ' stops a horizontal span at an occupied column before counting overflow', function () {
      const errors = []
      for (const rowspan of [true, false]) {
        const md = new MarkdownIt().use(multi, { ...options, rowspan }).use(provider, {
          errorHandler: err => errors.push(err)
        })
        for (const middle of ['| x || **y** |', '| x {colspan=2} | **y** | extra |']) {
          const src = separator + '| a | b {rowspan=2} | c |\n' + middle + '\n| d | e | f |'
          const html = md.render(src)
          assert.match(html, /<td>a<\/td>\n<td rowspan="2">b<\/td>\n<td>c<\/td>/)
          assert.match(html, /<tr>\n<td>x<\/td>\n<td><strong>y<\/strong><\/td>\n<\/tr>/)
          assert.doesNotMatch(html, /colspan|extra/)
          assert.match(html, /<td>d<\/td>\n<td>e<\/td>\n<td>f<\/td>/)
        }
      }
      assert.deepEqual(errors, [])
    })

    it(name + ' respects the original width of a marker next to an occupied column', function () {
      const md = setup([provider, multi], [])
      const top = separator + '| a | b {rowspan=2} | c |\n'
      assert.match(md.render(top + '| ^^ || y |'), /<td>a<\/td>[\s\S]*<td>\^\^<\/td>\n<td>y<\/td>/)
      assert.match(md.render(top + '| ^^ | ^^ |'), /<td rowspan="2">a<\/td>\n<td rowspan="2">b<\/td>\n<td rowspan="2">c<\/td>/)
      const wide = md.render('| --- | --- | --- | --- |\n| a | b | c {rowspan=2} | d |\n| x ||| y |')
      assert.match(wide, /<td colspan="2">x<\/td>\n<td>y<\/td>/)
    })

    it(name + ' keeps leading gaps, headers, multiline markers and body boundaries distinct', function () {
      const md = setup([multi, provider], [])
      const src = '| d {colspan=2} | f |\n| ^^ || h |\n' + separator +
        '| x {colspan=2} | y |\n| ^^ || h | \\\n| || next |\n\n|| k | l |\n| ^^ | ^^ | ^^ |'
      const html = md.render(src)
      assert.match(html, /<th colspan="2" rowspan="2">d<\/th>/)
      assert.match(html, /<td colspan="2" rowspan="2">x<\/td>/)
      assert.match(html, /<p>h\nnext<\/p>/)
      assert.match(html, /<td rowspan="2">k<\/td>\n<td rowspan="2">l<\/td>/)
      assert.match(html, /<tr>\n<td>\^\^<\/td>\n<\/tr>/)
    })
  }

  it('isolates a mixed table from other tables and respects disabled markers', function () {
    const ordinary = header + '| e | 5 ||\n{#ordinary}'
    const mixed = separator + '| a {colspan=2} | b |\n| ^^ || c |'
    for (const provider of [fork, upstream]) {
      const md = setup([multi, provider], [])
      const together = md.render(ordinary + '\n\n' + mixed)
      assert.equal(together, md.render(ordinary) + md.render(mixed))
      const disabled = new MarkdownIt().use(multi, { ...options, rowspan: false }).use(provider)
      assert.match(disabled.render(mixed), /<td colspan="2">\^\^<\/td>/)
      assert.doesNotMatch(disabled.render(mixed), /rowspan/)
    }
  })

  it('only uses spans accepted by the active attribute filter', function () {
    const src = separator + '| a [colspan=2] | b | c |\n| ^^ || h |'
    const md = new MarkdownIt().use(multi, options)
    const baseline = md.render(src)
    assert.match(baseline, /<td colspan="2">\^\^<\/td>/)
    md.use(upstream, { leftDelimiter: '[', rightDelimiter: ']', allowedAttributes: ['class'] })
    assert.match(md.render(src), /<td colspan="2">\^\^<\/td>/)
    const enabled = new MarkdownIt().use(multi, options).use(upstream, { leftDelimiter: '[', rightDelimiter: ']' })
    assert.match(enabled.render(src), /<td colspan="2" rowspan="2">a<\/td>/)
    enabled.disable('curly_attributes')
    assert.equal(enabled.render(src), baseline)
  })

  for (const [name, provider] of [['peaceroad', fork], ['upstream', upstream]]) {
    for (const top of ['| A || B |', '| A {colspan=2} | B |']) {
      it(name + ' keeps the last body column under ' + top, function () {
        const errors = []
        const src = top + '\n' + separator +
          '| x {colspan=2} | **y** | **extra** |\n\n| u {colspan=2} | v | extra |'
        for (const order of [[multi, provider], [provider, multi], [tableEx, multi, provider, strong, breaks]]) {
          const md = setup(order, errors)
          const tokens = md.parse(src, {})
          const html = md.renderer.render(tokens, md.options, {})
          assert.match(html, /<td colspan="2">x<\/td>\n<td><strong>y<\/strong><\/td>/)
          assert.match(html, /<td colspan="2">u<\/td>\n<td>v<\/td>/)
          assert.doesNotMatch(html, /extra/)
          assert.deepEqual(tokens.filter(t => t.type === 'td_open').map(t => t.hidden),
            [false, false, true, false, false, true])
        }
        assert.deepEqual(errors, [])
      })
    }
  }

  it('keeps filtering and plain parsing under a merged header', function () {
    const src = '| A || B |\n' + separator + '| x {colspan=2} | y | z |'
    const md = new MarkdownIt().use(multi)
    assert.match(md.render(src), /<td>x \{colspan=2\}<\/td>\n<td>y<\/td>\n<td>z<\/td>/)
    for (const provider of [fork, upstream]) {
      const filtered = new MarkdownIt().use(multi).use(provider, { allowedAttributes: ['class'] })
      assert.match(filtered.render(src), /<td>x<\/td>\n<td>y<\/td>\n<td>z<\/td>/)
      const normal = new MarkdownIt().use(multi).use(provider)
      assert.match(normal.render(src), /<td colspan="2">x<\/td>\n<td>y<\/td>/)
    }
  })

  it('keeps explicit row spans local to a body without raising calculation errors', function () {
    const src = header + '| r {rowspan=9} | b | c |\n\n| d | e | f |'
    for (const provider of [fork, upstream]) {
      const errors = []
      const md = setup([multi, provider], errors)
      const html = md.render(src)
      assert.match(html, /<tbody>\n<tr>\n<td>d<\/td>\n<td>e<\/td>\n<td>f<\/td>/)
      assert.deepEqual(errors, [])
    }
  })

  for (const [name, provider] of [['peaceroad', fork], ['upstream', upstream]]) {
    it(name + ' preserves a combined matrix, source maps, and table attributes', function () {
      const errors = []
      const md = setup([tableEx, multi, provider, strong, breaks], errors)
      const src = header + '| **r** | 5 ||\n| ^^ | x {colspan=2} | **hidden** |\n\n| next | a | b |\n{#report}'
      const tokens = md.parse(src, {})
      const html = md.renderer.render(tokens, md.options, {})
      assert.equal(tokens[0].attrGet('id'), 'report')
      assert.deepEqual(tokens.filter(t => t.type === 'tbody_open').map(t => t.map), [[2, 4], [5, 6]])
      assert.equal(tokens.filter(t => t.type === 'tbody_close' && !t.hidden).length, 2)
      assert.match(html, /<th rowspan="2" scope="row">r<\/th>\n<td colspan="2">5<\/td>/)
      assert.match(html, /<td colspan="2">x<\/td>/)
      assert.doesNotMatch(html, /hidden|<strong>/)
      assert.deepEqual(errors, [])
    })
  }

  it('leaves custom syntax, attribute filtering and inline ownership to upstream', function () {
    const md = new MarkdownIt().use(multi, options).use(upstream, {
      leftDelimiter: '[',
      rightDelimiter: ']',
      allowedAttributes: ['colspan', 'class'],
      allowedAttributeValues: ['2', 'ok']
    })
    const src = separator + '| a [colspan=2] | *b*[.ok] | **extra** |'
    assert.match(md.render(src), /<td colspan="2">a<\/td>\n<td><em class="ok">b<\/em><\/td>/)
    assert.doesNotMatch(md.render(src), /extra/)
    for (const cell of ['a [colspan=3]', 'a [rowspan=2]', 'a {colspan=2}']) {
      const html = md.render(src.replace('a [colspan=2]', cell))
      assert.match(html, /<td><strong>extra<\/strong><\/td>/)
      assert.doesNotMatch(html, /<td (rowspan|colspan)=/)
    }
  })

  it('keeps separate paragraphs and quoted values intact', function () {
    const src = header + '| 27" screen {data-note="b } c"} | a | b |'
    for (const order of [[multi, upstream], [upstream, multi]]) {
      const md = setup(order, [])
      assert.match(md.render(src), /<td data-note="b } c">27&quot; screen<\/td>/)
      assert.match(md.render(src + '\n\n{.one}\n{.two}'), /<\/table>\n<p class="two">\{\.one\}<\/p>/)
      assert.match(md.render(src + '\n{data-x="a} {b"}'), /^<table data-x="a\} \{b">/)
      assert.match(md.render(src + '\n{.one .two}'), /^<table class="one two">/)
      assert.match(md.render(src + '\n\n{.one} body {.two}'), /<p class="two">\{\.one\} body<\/p>/)
    }
  })

  it('bounds explicit spans, releases occupied columns and suppresses multiline cells', function () {
    const errors = []
    const md = setup([multi, upstream], errors)
    const src = header + '| a {rowspan=2} | b | c |\n' +
      '| x | y | **hidden** | \\\n| p | q | extra |\n' +
      '| next | e | f |\n| end | wide {colspan=9} | overflow |'
    const html = md.render(src)
    assert.doesNotMatch(html, /hidden|<strong>|extra|overflow/)
    assert.match(html, /<td>next<\/td>\n<td>e<\/td>\n<td>f<\/td>/)
    assert.match(html, /<td colspan="2">wide<\/td>/)
    assert.deepEqual(errors, [])
  })

  it('restores the body close even when a lone pipe gives no column widths', function () {
    const tokens = setup([multi, upstream], []).parse('|\n| a | b |', {})
    assert.ok(tokens.some(t => t.type === 'tbody_close'))
    assert.ok(!tokens.some(t => t.type === 'multimd_tbody_close'))
  })

  it('restores a following paragraph even when a table has no body', function () {
    const md = setup([multi, upstream], [])
    const src = header + '\n{.one}\n{.two}'
    const tokens = md.parse(src, {})
    const para = tokens.find(t => t.type === 'inline' && t.content === '{.one}\n{.two}')
    assert.equal(para.children[0].type, 'text')
    assert.match(md.renderer.render(tokens, md.options, {}), /<\/table>\n<p class="two">\{\.one\}<\/p>/)
  })

  it('skips empty attribute lists during upstream layout', function () {
    const md = setup([multi, upstream], [])
    let reads = 0
    md.core.ruler.before('multimd_table_finish_attrs', 'observe_plain_cells', state => {
      for (const token of state.tokens) {
        if (token.type !== 'td_open' || token.attrs.length) continue
        const get = token.attrGet
        token.attrGet = function (key) { reads++; return get.call(this, key) }
      }
    })
    md.core.ruler.after('multimd_table_finish_attrs', 'check_plain_cells', () => assert.equal(reads, 0))
    const html = md.render(separator + '| a | b | c |\n| d {colspan=2} | e | **extra** |')
    assert.match(html, /<td>c<\/td>/)
    assert.doesNotMatch(html, /extra/)
  })

  it('compacts only the suffix after the first accepted marker', function () {
    for (const provider of [fork, upstream]) {
      const md = setup([multi, provider], [])
      let before
      md.core.ruler.before('multimd_table_finish_attrs', 'protect_prefix', state => {
        const start = state.tokens.findIndex(t => t.type === 'inline' && t.content === '^^') - 1
        assert.ok(start > 0)
        before = state.tokens = new Proxy(state.tokens, {
          set (tokens, key, value) {
            if (Number(key) < start) assert.fail('unmodified prefix was rewritten')
            return Reflect.set(tokens, key, value)
          }
        })
      })
      md.core.ruler.after('multimd_table_finish_attrs', 'check_identity', state => assert.equal(state.tokens, before))
      const table = separator + '| a {colspan=2} | b |\n| ^^ || ^^ |\n| ^^ || c |'
      const html = md.render('before\n\n' + table + '\n\n\n' + table + '\n\nafter')
      assert.equal(html.match(/rowspan="3"/g).length, 2)
      assert.doesNotMatch(html, /\^\^/)
      assert.match(html, /<p>after<\/p>/)
    }
  })

  it('keeps both the delegate and document local to the current parser', function () {
    const md = setup([multi, upstream], [])
    const plain = new MarkdownIt().use(upstream)
    const paragraph = 'Text *note*{.label} {.para}'
    const src = header + '| e | 5 ||\n{#one}\n\n' + paragraph + '\n\n' + separator + '| x {colspan=2} | y | z |'
    assert.equal(md.render(paragraph), plain.render(paragraph))
    const tokens = md.parse(src, {})
    assert.equal(tokens.filter(t => t.type === 'tbody_close').length, 2)
    assert.equal(tokens.some(t => t.type.startsWith('multimd_')), false)
    const html = md.renderer.render(tokens, md.options, {})
    assert.ok(html.includes(plain.render(paragraph)))
    assert.match(html, /^<table id="one">/)
    assert.match(html, /<td colspan="2">5<\/td>/)
    assert.doesNotMatch(html, /<td>z<\/td>/)
  })

  it('leaves foreign tables and empty headers under their original rules', function () {
    const plain = new MarkdownIt()
    const md = setup([multi, upstream], [])
    const other = header + '| 27" monitor {.wide} | a | b |'
    md.core.ruler.after('inline', 'insert_native_table', state => {
      state.tokens.unshift(...plain.parse(other, {}))
    })
    const expected = new MarkdownIt().use(upstream).render(other)
    assert.equal(md.render(header), expected + plain.render(header))
    const html = md.render(header + '| e | 5 ||')
    assert.ok(html.startsWith(expected))
    assert.match(html, /<td colspan="2">5<\/td>/)
  })

  it('observes late registration and enable/disable on the same parser', function () {
    const md = new MarkdownIt().use(multi, options)
    const src = header + '| e | 5 ||\n| a {colspan=2} | b | **extra** |'
    const baseline = md.render(src)
    md.use(upstream)
    const html = md.render(src)
    assert.match(html, /<td colspan="2">5<\/td>/)
    assert.doesNotMatch(html, /extra/)
    md.disable('curly_attributes')
    assert.equal(md.render(src), baseline)
    md.enable('curly_attributes')
    assert.equal(md.render(src), html)
    assert.equal(md.renderInline('**a**{.hot}'), '<strong class="hot">a</strong>')
  })

  it('applies attrs before joining Japanese lines in multiline cells', function () {
    const errors = []
    const src = header + '| **太字** | 日本 | 語 | \\\n| テスト | 東京 | 文 |\n{#report}'
    for (const provider of [fork, upstream]) {
      for (const normalizeSoftBreaks of [false, true]) {
        const md = setup([tableEx, multi, provider, strong, breaks], errors, { normalizeSoftBreaks })
        const html = md.render(src)
        assert.match(html, /^<table id="report">/)
        const paragraph = md.render('**太字**\nテスト')
        assert.ok(html.includes(paragraph))
        if (normalizeSoftBreaks) assert.match(html, /<p><strong>太字<\/strong>テスト<\/p>/)
        assert.match(html, /<p>日本東京<\/p>/)
      }
    }
    assert.deepEqual(errors, [])
  })
})
