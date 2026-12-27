import assert from 'node:assert/strict'
import markdownit from 'markdown-it'
import multimd_table from '../index.mjs'
import table from '../lib/table.mjs'
import DFA from '../lib/dfa.mjs'

describe('DFA', function () {
  it('passes the matched data to the action without rescanning', function () {
    const dfa = new DFA()
    const row = { bounds: [0, 2] }
    let calls = 0
    let result
    dfa.set_highest_alphabet(1)
    dfa.set_initial_state(1)
    dfa.set_accept_states([0])
    dfa.update_transition(1, { 1: 0 })
    dfa.set_match_alphabets({ 1: () => { calls++; return row } })
    dfa.set_actions((line, state, type, match) => { result = match })
    assert.equal(dfa.execute(0, 1), true)
    assert.equal(calls, 1)
    assert.equal(result, row)
  })
})

describe('table recognition', function () {
  const md = markdownit().use(multimd_table, { headerless: true })
  const options = { headerless: true, multibody: true, multiline: true }

  function check (source, silent, expected) {
    const state = new md.block.State(source, md, {}, [])
    const ends = state.eMarks.slice()
    state.Token = function () { assert.fail('unexpected token allocation') }
    assert.equal(table(options, state, 0, state.lineMax, silent), expected)
    assert.equal(state.line, 0)
    assert.deepEqual(state.tokens, [])
    assert.deepEqual(state.eMarks, ends)
  }

  it('rejects ordinary text even when a later line contains a pipe', function () {
    check('text\nA | B\n--- | ---\nx | y', false, false)
    check('text\nA | B\n--- | ---\nx | y', true, false)
  })

  it('recognizes tables without building tokens during paragraph lookahead', function () {
    check('[Sales]\nA | B\n--- | ---\nx | y \\\nz | w', true, true)
    check('--- | ---\nx | y', true, true)
    check('--- | ---\n[Title]', true, false)
    check('A | B\nx | y', true, false)
  })

  it('stops lookahead when the first real row and separator are known', function () {
    for (const first of ['A | B\n--- | ---', '--- | ---\na | b', '[Title]\n--- | ---\na | b']) {
      const state = new md.block.State(first + '\n' + '| more | rows |\n'.repeat(400), md, {}, [])
      const next = first.split('\n').length
      Object.defineProperty(state.bMarks, next, {
        get () { assert.fail('lookahead reached an unnecessary body row') }
      })
      assert.equal(table(options, state, 0, state.lineMax, true), true)
      assert.equal(state.line, 0)
      assert.deepEqual(state.tokens, [])
    }
  })

  it('scans each header and continuation line once and keeps its final cell', function () {
    const src = ['| A | B | \\', '| X | Y |', '| - | - |', 'a | b \\', 'c | d'].join('\n')
    const state = new md.block.State(src, md, {}, [])
    const visits = new Set()
    const skip = state.skipSpacesBack
    state.skipSpacesBack = function (pos, head) {
      assert.ok(!visits.has(pos), 'duplicate scan ending at ' + pos)
      visits.add(pos)
      return skip.call(this, pos, head)
    }
    assert.equal(table(options, state, 0, state.lineMax, false), true)
    const rows = state.tokens.filter(t => t.type === 'tr_open')
    assert.deepEqual(rows.map(t => t.map), [[0, 2], [3, 5]])
    assert.deepEqual(state.tokens.filter(t => t.type === 'inline').map(t => t.content), ['A\n X', 'B\n Y', 'a\nc', 'b\n d'])
  })

  it('keeps a link at the start of a header distinct from a caption', function () {
    const html = md.render('[A](/a) | B\n--- | ---\nx | y')
    assert.match(html, /<th><a href="\/a">A<\/a><\/th>/)
    assert.doesNotMatch(html, /<caption/)
  })

  it('keeps row groups and header options local to each parser', function () {
    const other = markdownit().use(multimd_table, { multibody: false })
    const source = '| --- | --- |\n| a | b |\n\n| c | d |'
    const first = md.render(source)
    assert.equal(first.match(/<tbody>/g).length, 2)
    assert.doesNotMatch(other.render(source), /<table>/)
    assert.equal(md.render(source), first)
  })

  it('ignores a leading empty slot and preserves a wider horizontal marker', function () {
    const parser = markdownit().use(multimd_table, { rowspan: true })
    const html = parser.render('A | B\n--- | ---\n||x|\n|a|b|\n|^^||')
    assert.match(html, /<td>x<\/td>/)
    assert.match(html, /<td>a<\/td>\n<td>b<\/td>/)
    assert.doesNotMatch(html, /rowspan/)
    assert.match(html, /<td colspan="2">\^\^<\/td>/)
  })
})

describe('table options', function () {
  for (let mask = 0; mask < 32; mask++) {
    const options = {
      multiline: !!(mask & 1),
      rowspan: !!(mask & 2),
      headerless: !!(mask & 4),
      multibody: !!(mask & 8),
      autolabel: !!(mask & 16)
    }

    it(JSON.stringify(options), function () {
      const md = markdownit().use(multimd_table, options)
      const tokens = md.parse('before\n[Sales]\nA | B\n--- | ---\nr | 1\n^^ | 2\n\ns | 3', {})
      const caption = tokens.find(t => t.type === 'caption_open')
      assert.deepEqual(caption.map, [1, 2])
      assert.equal(caption.attrGet('id'), options.autolabel ? 'sales' : null)
      assert.equal(tokens.filter(t => t.type === 'tbody_open').length, options.multibody ? 2 : 1)
      assert.equal(tokens.find(t => t.type === 'td_open').attrGet('rowspan'), options.rowspan ? 2 : null)
      assert.equal(tokens.some(t => t.content === '^^'), !options.rowspan)

      const labelled = md.render('[Title][Chosen]\nA | B\n--- | ---\nx | y')
      assert.match(labelled, /<caption id="chosen">Title<\/caption>/)
      const headerless = md.render('| --- | --- |\n| a | b |')
      assert.equal(headerless.includes('<table>'), options.headerless)
      assert.doesNotMatch(headerless, /<thead>/)

      const rows = md.parse('before\n\nA | B\n--- | ---\n1 | 2 \\\n3 | 4\n5 | 6 \\\n7 | 8', {})
      const maps = rows.filter(t => t.type === 'tr_open').map(t => t.map)
      assert.deepEqual(maps, options.multiline
        ? [[2, 3], [4, 6], [6, 8]]
        : [[2, 3], [4, 5], [5, 6], [6, 7], [7, 8]])
      const cell = rows.find(t => t.type === 'inline' && t.content.startsWith('5'))
      assert.equal(cell.content, options.multiline ? '5\n7' : '5')
      assert.deepEqual(cell.map, options.multiline ? [6, 8] : [6, 7])
    })
  }
})
