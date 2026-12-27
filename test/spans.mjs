import assert from 'node:assert/strict'
import MarkdownIt from 'markdown-it'
import multimdTable from '../index.mjs'

describe('row and section boundaries', function () {
  const md = new MarkdownIt().use(multimdTable, { multiline: true, rowspan: true, headerless: true })
  const separator = '| --- | --- | --- |'

  for (const middle of ['| d || f |', '| d |', '|| e | f |']) {
    it('only merges with the preceding row at a cell start after ' + middle, function () {
      const last = middle.startsWith('||') ? '| ^^ | g | h |' : '| g | ^^ | h |'
      const src = [separator, '| a | b | c |', middle, last].join('\n')
      const html = md.render(src)
      assert.doesNotMatch(html, /rowspan/)
      assert.match(html, /<td>\^\^<\/td>/)
    })
  }

  it('extends an explicit blank cell but never the inside of a horizontal span', function () {
    const last = '| g | ^^ | h |'
    const blank = md.render([separator, '| d |  | f |', last].join('\n'))
    assert.match(blank, /<td>d<\/td>\n<td rowspan="2"><\/td>\n<td>f<\/td>/)
    assert.match(blank, /<tr>\n<td>g<\/td>\n<td>h<\/td>\n<\/tr>/)
    const covered = md.render([separator, '| d || f |', last].join('\n'))
    assert.match(covered, /<td colspan="2">d<\/td>\n<td>f<\/td>/)
    assert.match(covered, /<tr>\n<td>g<\/td>\n<td>\^\^<\/td>\n<td>h<\/td>\n<\/tr>/)
  })

  for (const [last, cells] of [
    ['| ^^ | g | h |', '<td>^^</td>\n<td>g</td>\n<td>h</td>'],
    ['| ^^ |  | h |', '<td>^^</td>\n<td></td>\n<td>h</td>'],
    ['| ^^ | ^^ | h |', '<td>^^</td>\n<td>^^</td>\n<td>h</td>'],
    ['| ^^ |', '<td>^^</td>'],
    ['| ^^ |||', '<td colspan="3">^^</td>']
  ]) {
    it('preserves the entire conflicting row ' + last, function () {
      const src = [separator, '| d || f |', last].join('\n')
      assert.equal(md.render(src), [
        '<table>', '<tbody>', '<tr>', '<td colspan="2">d</td>', '<td>f</td>', '</tr>',
        '<tr>', cells, '</tr>', '</tbody>', '</table>', ''
      ].join('\n'))
    })
  }

  it('ends only the conflicting span in a chain and preserves adjacent continuations', function () {
    const src = [
      '| --- | --- | --- | --- | --- |',
      '| left | wide ||| right |',
      '| ^^ | ^^ ||| ^^ |',
      '| ^^ | ^^ || **kept** | ^^ |',
      '| x | y | ^^ | z | w |'
    ].join('\n')
    const tokens = md.parse(src, {})
    const cells = tokens.filter(t => t.type === 'td_open')
    assert.deepEqual(cells.slice(0, 5).map(t => [t.attrGet('colspan'), t.attrGet('rowspan'), t.map]), [
      [null, 3, [1, 2]], [3, 2, [1, 2]], [null, 3, [1, 2]], [2, null, [3, 4]], [null, null, [3, 4]]
    ])
    const html = md.renderer.render(tokens, md.options, {})
    assert.match(html, /<td colspan="2">\^\^<\/td>\n<td><strong>kept<\/strong><\/td>/)
    assert.match(html, /<td>y<\/td>\n<td>\^\^<\/td>\n<td>z<\/td>/)
  })

  it('checks header widths independently of the body and the rowspan option', function () {
    const src = ['| d || f |', '| ^^ | g | h |', separator, '| x || z |', '| ^^ || last |'].join('\n')
    const html = md.render(src)
    assert.match(html, /<th colspan="2">d<\/th>/)
    assert.match(html, /<th>\^\^<\/th>\n<th>g<\/th>\n<th>h<\/th>/)
    assert.match(html, /<td colspan="2" rowspan="2">x<\/td>/)
    const disabled = new MarkdownIt().use(multimdTable).render(src)
    assert.doesNotMatch(disabled, /rowspan/)
    assert.match(disabled, /<td colspan="2">\^\^<\/td>/)
  })

  it('keeps text on later physical lines of a proposed continuation', function () {
    const top = [separator, '| d || f |', '| ^^ || h | \\'].join('\n') + '\n'
    assert.match(md.render(top + '| || next |'), /<td colspan="2" rowspan="2">d<\/td>/)
    for (const last of ['| *keep* || next |', '| | *keep* | next |']) {
      const html = md.render(top + last)
      assert.doesNotMatch(html, /rowspan/)
      assert.match(html, /\^\^/)
      assert.match(html, /<em>keep<\/em>/)
      assert.match(html, /next/)
    }
  })

  it('keeps a rectangular span and starts the next body independently', function () {
    const src = [separator, '| a | b ||', '| x | ^^ ||', '| y | ^^ ||', '', '| z | ^^ | f |'].join('\n')
    const html = md.render(src)
    assert.match(html, /<td colspan="2" rowspan="3">b<\/td>/)
    assert.match(html, /<\/tbody>\n<tbody>\n<tr>\n<td>z<\/td>\n<td>\^\^<\/td>/)
  })

  it('ends pending multiline rows at separators and blank lines', function () {
    const src = ['| A | B | C | \\', separator, '| d | e | f | \\', '', '| g | h | i |'].join('\n')
    const tokens = md.parse(src, {})
    const sections = tokens.filter(t => ['thead_open', 'tbody_open'].includes(t.type))
    assert.deepEqual(sections.map(t => t.map), [[0, 1], [2, 3], [4, 5]])
    assert.deepEqual(tokens.filter(t => t.type === 'inline').map(t => t.content), 'ABCdefghi'.split(''))
    assert.match(md.render(src), /<\/thead>\n<tbody>[\s\S]*<\/tbody>\n<tbody>/)
  })
})
