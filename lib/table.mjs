import DFA from './dfa.mjs'

function scan_bound_indices (state, line, max = state.eMarks[line]) {
  /**
   * Naming convention of positional variables
   * - list-item
   * ·········longtext······\n
   *   ^head  ^start  ^end  ^max
   */
  const start = state.bMarks[line] + state.sCount[line]
  const head = state.bMarks[line] + state.blkIndent
  const end = state.skipSpacesBack(max, head)
  const bounds = []; let pos; let posjump
  let escaped = false; let code = false; let serial = 0

  /* Scan for valid pipe character position */
  for (pos = start; pos < end; pos++) {
    switch (state.src.charCodeAt(pos)) {
      case 0x5c /* \ */:
        escaped = true; break
      case 0x60 /* ` */:
        posjump = state.skipChars(pos, 0x60) - 1
        /* make \` closes the code sequence, but not open it;
           the reason is that `\` is correct code block */
        /* eslint-disable-next-line brace-style */
        if (posjump > pos) {
          if (!code) {
            if (serial === 0) { serial = posjump - pos } else if (serial === posjump - pos) { serial = 0 }
          }
          pos = posjump
        } else if (code || (!escaped && !serial)) { code = !code }
        escaped = false; break
      case 0x7c /* | */:
        if (!code && !escaped) { bounds.push(pos) }
        escaped = false; break
      default:
        escaped = false; break
    }
  }
  if (bounds.length === 0) {
    return bounds
  }

  /* Pad in newline characters on last and this line */
  if (bounds[0] > head) { bounds.unshift(head - 1) }
  if (bounds[bounds.length - 1] < end - 1) { bounds.push(end) }

  return bounds
}

function table_caption (state, silent, options, line) {
  const start = state.bMarks[line] + state.sCount[line]
  if (state.src.charCodeAt(start) !== 0x5B /* [ */) { return false }
  const max = state.eMarks[line]
  /* A non-greedy qualifier allows the label to be matched */
  const capRE = /^\[(.+?)\](\[([^[\]]+)\])?\s*$/
  const matches = state.src.slice(start, max).match(capRE)

  if (!matches) { return false }
  if (silent) { return true }

  const meta = { text: matches[1], label: null }

  if (!options.autolabel && !matches[2]) { return meta }

  meta.label = matches[2] || matches[1]
  meta.label = meta.label.toLowerCase().replace(/\W+/g, '')

  return meta
}

function table_row (state, silent, options, line) {
  const bounds = scan_bound_indices(state, line)

  if (bounds.length < 2) { return false }
  if (silent) { return true }

  const meta = { bounds, multiline: null }

  if (options.multiline) {
    const pos = state.eMarks[line] - 1 /* where backslash should be */
    meta.multiline = (state.src.charCodeAt(pos) === 0x5C/* \ */)
    if (meta.multiline) {
      // Exclude the continuation marker without changing the block state's line end.
      const start = state.bMarks[line] + state.sCount[line]
      meta.bounds = scan_bound_indices(state, line, state.skipSpacesBack(pos, start))
    }
  }

  return meta
}

function table_separator (state, silent, line) {
  /* Only separator needs to check indents */
  if (state.sCount[line] - state.blkIndent >= 4) { return false }
  const bounds = scan_bound_indices(state, line)
  if (bounds.length === 0) { return false }

  const meta = silent ? null : { aligns: [], wraps: [] }
  const sepRE = /^:?(-+|=+):?\+?$/
  let c; let text; let align

  for (c = 0; c < bounds.length - 1; c++) {
    text = state.src.slice(bounds[c] + 1, bounds[c + 1]).trim()
    if (!sepRE.test(text)) { return false }
    if (silent) { continue }

    meta.wraps.push(text.charCodeAt(text.length - 1) === 0x2B/* + */)
    align = ((text.charCodeAt(0) === 0x3A/* : */) << 4) |
             (text.charCodeAt(text.length - 1 - meta.wraps[c]) === 0x3A)
    switch (align) {
      case 0x00: meta.aligns.push('');       break
      case 0x01: meta.aligns.push('right');  break
      case 0x10: meta.aligns.push('left');   break
      case 0x11: meta.aligns.push('center'); break
    }
  }
  return silent || meta
}

function createTableGrammar (multibody) {
  /**
   * Regex pseudo code for table:
   *     caption? header+ separator (data+ empty)* data+ caption?
   *
   * We use DFA to emulate this plugin. Types with lower precedence are
   * set-minus from all the formers.  Noted that separator should have higher
   * precedence than header or data.
   *   |  state  | caption separator header data empty | --> lower precedence
   *   | 0x10100 |    1        0       1     0     0   |
   */
  const tableDFA = new DFA()
  tableDFA.set_highest_alphabet(0x10000)
  tableDFA.set_accept_states([0x10010, 0x10011, 0x00000])
  tableDFA.set_transitions({
    0x10100: { 0x10000: 0x00100, 0x00100: 0x01100 },
    0x11100: { 0x10000: 0x01100, 0x01000: 0x10010, 0x00100: 0x01100 },
    0x00100: { 0x00100: 0x01100 },
    0x01100: { 0x01000: 0x10010, 0x00100: 0x01100 },
    0x10010: { 0x10000: 0x00000, 0x00010: 0x10011 },
    0x10011: { 0x10000: 0x00000, 0x00010: 0x10011, 0x00001: 0x10010 }
  })
  if (!multibody) {
    tableDFA.update_transition(0x10010,
      { 0x10000: 0x00000, 0x00010: 0x10010 }  // 0x10011 is never reached
    )
  }
  return tableDFA
}

const multiBodyGrammar = createTableGrammar(true)
const singleBodyGrammar = createTableGrammar(false)

function table (options, state, startLine, endLine, silent) {
  if (startLine + 2 > endLine) { return false }

  // Only a caption may start a table without a pipe on this line.
  const start = state.bMarks[startLine] + state.sCount[startLine]
  if (state.src.charCodeAt(start) !== 0x5B /* [ */ &&
      !state.src.slice(start, state.eMarks[startLine]).includes('|')) {
    return false
  }

  // Share only the grammar. Each parse owns its initial state, matchers and actions.
  const tableDFA = Object.create(options.multibody ? multiBodyGrammar : singleBodyGrammar)
  tableDFA.set_initial_state(options.headerless ? 0x11100 : 0x10100)
  const matchRow = table_row.bind(this, state, silent, options)
  tableDFA.set_match_alphabets({
    0x10000: table_caption.bind(this, state, silent, options),
    0x01000: table_separator.bind(this, state, silent),
    0x00100: matchRow,
    0x00010: matchRow,
    0x00001: state.isEmpty.bind(state)
  })

  // A separator alone is not a table, even in headerless mode.
  if (silent) {
    let hasRow = false
    tableDFA.set_actions(function (_line, _state, type) {
      if (type === 0x00100 || type === 0x00010) { hasRow = true }
    })
    return tableDFA.execute(startLine, endLine) && hasRow
  }

  let grp = 0x10; let mtr = -1
  let token; let trToken
  let colspan; let leftToken
  let rowspan; let upTokens
  let tableLines; let tgroupLines
  let tag; let text; let r; let c; let b; let t
  let blockState

  /**
   * First pass: validate and collect info into table token. IR is stored in
   * markdown-it `token.meta` to be pushed later. table/tr open tokens are
   * generated here.
   */
  const tableToken = new state.Token('table_open', 'table', 1)
  tableToken.meta  = { sep: null, cap: null, tr: [] }

  /* Don't mix up DFA `_state` and markdown-it `state` */
  tableDFA.set_actions(function (_line, _state, _type, match) {
    switch (_type) {
      case 0x10000:
        if (tableToken.meta.cap) { break }
        tableToken.meta.cap       = match
        tableToken.meta.cap.map   = [_line, _line + 1]
        tableToken.meta.cap.first = (_line === startLine)
        break
      case 0x01000:
        tableToken.meta.sep     = match
        tableToken.meta.sep.map = [_line, _line + 1]
        if (trToken) { trToken.meta.grp |= 0x01 }
        grp = 0x10
        break
      case 0x00100:
      case 0x00010:
        trToken           = new state.Token('tr_open', 'tr', 1)
        trToken.map       = [_line, _line + 1]
        trToken.meta      = match
        trToken.meta.type = _type
        trToken.meta.grp  = grp
        grp               = 0x00
        tableToken.meta.tr.push(trToken)
        /* Multiline. Merge trTokens as an entire multiline trToken */
        if (options.multiline) {
          if (trToken.meta.multiline && mtr < 0) {
            /* Start line of multiline row. mark this trToken */
            mtr = tableToken.meta.tr.length - 1
          } else if (!trToken.meta.multiline && mtr >= 0) {
            /* End line of multiline row. merge forward until the marked trToken */
            token               = tableToken.meta.tr[mtr]
            token.meta.mbounds  = tableToken.meta.tr
              .slice(mtr).map(function (tk) { return tk.meta.bounds })
            token.map[1]        = trToken.map[1]
            trToken             = token
            tableToken.meta.tr.length = mtr + 1
            mtr = -1
          }
        }
        break
      case 0x00001:
        trToken.meta.grp |= 0x01
        grp = 0x10
        break
    }
  })

  if (tableDFA.execute(startLine, endLine) === false) { return false }
  if (!tableToken.meta.tr.length) { return false } // false under headerless corner case

  // Close the last row group even when the table ends without a blank line.
  trToken.meta.grp |= 0x01

  /**
   * Second pass: actually push the tokens into `state.tokens`.
   * thead/tbody/th/td open tokens and all closed tokens are generated here;
   * thead/tbody are generally called tgroup; td/th are generally called tcol.
   */
  tableToken.map   = tableLines = [startLine, 0]
  tableToken.block = true
  tableToken.level = state.level++
  state.tokens.push(tableToken)

  if (tableToken.meta.cap) {
    token          = state.push('caption_open', 'caption', 1)
    token.map      = tableToken.meta.cap.map

    const attrs      = []
    const capSide    = tableToken.meta.cap.first ? 'top' : 'bottom'

    /* Null is possible when disabled the option autolabel */
    if (tableToken.meta.cap.label !== null) {
      attrs.push(['id', tableToken.meta.cap.label])
    }

    /* Add caption-side inline-CSS to <caption> tag, if caption is below the markdown table. */
    if (capSide !== 'top') {
      attrs.push(['style', 'caption-side: ' + capSide])
    }

    token.attrs    = attrs

    token          = state.push('inline', '', 0)
    token.content  = tableToken.meta.cap.text
    token.map      = tableToken.meta.cap.map
    token.children = []

    token          = state.push('caption_close', 'caption', -1)
  }

  for (r = 0; r < tableToken.meta.tr.length; r++) {
    leftToken = null

    /* Push in thead/tbody and tr open tokens */
    trToken = tableToken.meta.tr[r]
    if (trToken.meta.grp & 0x10) {
      tag = (trToken.meta.type === 0x00100) ? 'thead' : 'tbody'
      token     = state.push(tag + '_open', tag, 1)
      token.map = tgroupLines = [trToken.map[0], 0]  // array ref
      if (options.rowspan) { upTokens = [] }
    }
    trToken.block = true
    trToken.level = state.level++
    state.tokens.push(trToken)

    /* Push in th/td tokens */
    const mbounds = options.multiline && trToken.meta.mbounds
    // Reuse the blank lines that keep each cell's block maps at their source lines.
    const padding = mbounds ? '\n'.repeat(trToken.map[0]) : ''
    const bounds = trToken.meta.bounds
    tag = (trToken.meta.type === 0x00100) ? 'th' : 'td'
    for (c = 0; c < bounds.length - 1; c++) {
      text = state.src.slice(bounds[c] + 1, bounds[c + 1])

      if (text === '') {
        if (!leftToken) { continue }
        colspan = leftToken.attrGet('colspan')
        leftToken.attrSet('colspan', colspan === null ? 2 : colspan + 1)
        continue
      }
      const content = text.trim()
      if (options.rowspan && upTokens[c] && content === '^^') {
        rowspan = upTokens[c].attrGet('rowspan')
        upTokens[c].attrSet('rowspan', rowspan === null ? 2 : rowspan + 1)
        leftToken = null
        continue
      }

      token       = state.push(tag + '_open', tag, 1)
      token.map   = trToken.map
      token.attrs = []
      if (tableToken.meta.sep.aligns[c]) {
        token.attrs.push(['style', 'text-align:' + tableToken.meta.sep.aligns[c]])
      }
      if (tableToken.meta.sep.wraps[c]) {
        token.attrs.push(['class', 'extend'])
      }

      leftToken = token
      if (options.rowspan) { upTokens[c] = token }

      /* Multiline. Join the text and feed into markdown-it blockParser. */
      if (mbounds) {
        const lines = [text.trimRight()]
        for (b = 1; b < mbounds.length; b++) {
          /* Line with N bounds has cells indexed from 0 to N-2 */
          if (c > mbounds[b].length - 2) { continue }
          lines.push(state.src.slice(mbounds[b][c] + 1, mbounds[b][c + 1]).trimRight())
        }
        blockState = new state.md.block.State(padding + lines.join('\n'), state.md, state.env, [])
        blockState.level = trToken.level + 1
        // Start tokenizing from the actual content (trToken.map[0])
        state.md.block.tokenize(blockState, trToken.map[0], blockState.lineMax)
        for (t = 0; t < blockState.tokens.length; t++) {
          state.tokens.push(blockState.tokens[t])
        }
      } else {
        token          = state.push('inline', '', 0)
        token.content  = content
        token.map      = trToken.map
        token.level    = trToken.level + 1
        token.children = []
      }

      token = state.push(tag + '_close', tag, -1)
    }

    /* Push in tr and thead/tbody closed tokens */
    state.push('tr_close', 'tr', -1)
    if (trToken.meta.grp & 0x01) {
      tag = (trToken.meta.type === 0x00100) ? 'thead' : 'tbody'
      token = state.push(tag + '_close', tag, -1)
      tgroupLines[1] = trToken.map[1]
    }
  }

  tableLines[1] = Math.max(
    tgroupLines[1],
    tableToken.meta.sep.map[1],
    tableToken.meta.cap ? tableToken.meta.cap.map[1] : -1
  )
  token = state.push('table_close', 'table', -1)

  state.line = tableLines[1]
  return true
}

export default table
