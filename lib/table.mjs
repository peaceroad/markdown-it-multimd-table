import DFA from './dfa.mjs'

const captionPattern = /^\[(.+?)\](\[([^[\]]+)\])?\s*$/
const separatorPattern = /^:?(-+|=+):?\+?$/

function scan_bound_indices (state, line) {
  /**
   * Naming convention of positional variables
   * - list-item
   * ·········longtext······\n
   *   ^head  ^start  ^end  ^max
   */
  const start = state.bMarks[line] + state.sCount[line]
  const head = state.bMarks[line] + state.blkIndent
  const end = state.skipSpacesBack(state.eMarks[line], head)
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
  const matches = captionPattern.exec(state.src.slice(start, max))

  if (!matches) { return false }
  if (silent) { return true }

  const meta = { text: matches[1], label: null }

  if (!options.autolabel && !matches[2]) { return meta }

  meta.label = matches[2] || matches[1]
  meta.label = meta.label.toLowerCase().replace(/\W+/g, '')

  return meta
}

function table_row (state, silent, options, line, bounds = scan_bound_indices(state, line)) {
  if (bounds.length < 2) { return false }
  if (silent) { return true }

  const pos = state.eMarks[line] - 1
  const multiline = options.multiline ? state.src.charCodeAt(pos) === 0x5C /* \ */ : null
  if (multiline) {
    // A trailing backslash always adds a synthetic right boundary. Removing
    // it can only shift that boundary or expose the final pipe.
    const end = state.skipSpacesBack(pos, state.bMarks[line] + state.sCount[line])
    if (bounds[bounds.length - 2] === end - 1) bounds.pop()
    else bounds[bounds.length - 1] = end
  }
  return { bounds, multiline }
}

// A marker or an empty slot on the first line cannot consume text
// contributed by a later line of the same logical row.
function hasMoreText (src, mbounds, column) {
  for (let i = 1; i < mbounds.length; i++) {
    const line = mbounds[i]
    if (column + 1 < line.length && src.slice(line[column] + 1, line[column + 1]).trim()) return true
  }
  return false
}

function table_separator (state, silent, line, bounds) {
  /* Only separator needs to check indents */
  if (state.sCount[line] - state.blkIndent >= 4) { return false }
  if (bounds.length === 0) { return false }

  const meta = silent ? null : { aligns: [], wraps: [] }

  for (let c = 0; c < bounds.length - 1; c++) {
    const text = state.src.slice(bounds[c] + 1, bounds[c + 1]).trim()
    if (!separatorPattern.test(text)) return false
    if (silent) continue

    const wrap = text.endsWith('+')
    const left = text.startsWith(':')
    const right = text[text.length - (wrap ? 2 : 1)] === ':'
    meta.wraps.push(wrap)
    if (left) meta.aligns.push(right ? 'center' : 'left')
    else meta.aligns.push(right ? 'right' : '')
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
  // In header states the separator has priority. Reuse its pipe scan
  // when the same line is instead a header. Data rows scan independently.
  let headerBounds
  tableDFA.set_match_alphabets({
    0x10000: line => table_caption(state, silent, options, line),
    0x01000: line => {
      headerBounds = scan_bound_indices(state, line)
      return table_separator(state, silent, line, headerBounds)
    },
    0x00100: line => table_row(state, silent, options, line, headerBounds),
    0x00010: line => table_row(state, silent, options, line),
    0x00001: state.isEmpty.bind(state)
  })

  // A separator alone is not a table, even in headerless mode.
  if (silent) {
    let hasRow = false
    tableDFA.set_actions(function (_line, _state, type) {
      if (type === 0x00100 || type === 0x00010) { hasRow = true }
    })
    // Once a separator and a row are accepted, later body lines cannot
    // invalidate the table. Leave the full scan to the actual block parse.
    return tableDFA.execute(startLine, endLine, () => hasRow) && hasRow
  }

  let grp = 0x10; let mtr = -1
  let trToken

  /**
   * First pass: validate and collect info into table token. IR is stored in
   * markdown-it `token.meta` to be pushed later. table/tr open tokens are
   * generated here.
   */
  const tableToken = new state.Token('table_open', 'table', 1)
  const rows = []
  tableToken.meta = { sep: null, cap: null, tr: rows }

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
        // A continuation cannot cross a header or body boundary.
        mtr = -1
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
        rows.push(trToken)
        /* Multiline. Merge trTokens as an entire multiline trToken */
        if (options.multiline) {
          if (trToken.meta.multiline && mtr < 0) {
            /* Start line of multiline row. mark this trToken */
            mtr = rows.length - 1
          } else if (!trToken.meta.multiline && mtr >= 0) {
            /* End line of multiline row. merge forward until the marked trToken */
            trToken = rows[mtr]
            const lines = []
            for (let i = mtr; i < rows.length; i++) lines.push(rows[i].meta.bounds)
            trToken.meta.mbounds = lines
            trToken.map[1] = _line + 1
            rows.length = mtr + 1
            mtr = -1
          }
        }
        break
      case 0x00001:
        mtr = -1
        trToken.meta.grp |= 0x01
        grp = 0x10
        break
    }
  })

  if (!tableDFA.execute(startLine, endLine) || !rows.length) return false

  // Close the last row group even when the table ends without a blank line.
  trToken.meta.grp |= 0x01
  const { sep, cap } = tableToken.meta
  const firstRow = state.bMarks[rows[0].map[0]]
  const deferred = options.prepareSpans && options.prepareSpans(
    state.src.slice(firstRow, state.eMarks[trToken.map[1] - 1]), tableToken, state.bMarks[sep.map[0]] - firstRow
  )

  // Emit the validated table. All row maps and the caption position
  // are known before any child tokens are pushed.
  const end = Math.max(trToken.map[1], sep.map[1], cap ? cap.map[1] : 0)
  tableToken.map = [startLine, end]
  tableToken.block = true
  tableToken.level = state.level++
  state.tokens.push(tableToken)

  if (cap) {
    const open = state.push('caption_open', 'caption', 1)
    open.map = cap.map
    open.attrs = []
    if (cap.label !== null) open.attrs.push(['id', cap.label])
    if (!cap.first) open.attrs.push(['style', 'caption-side: bottom'])
    const inline = state.push('inline', '', 0)
    inline.content = cap.text
    inline.map = cap.map
    inline.children = []
    state.push('caption_close', 'caption', -1)
  }

  let upTokens; let markers; let tgroupLines
  const { aligns, wraps } = sep
  for (const trToken of rows) {
    const header = trToken.meta.type === 0x00100
    const group = header ? 'thead' : 'tbody'
    const tag = header ? 'th' : 'td'
    if (trToken.meta.grp & 0x10) {
      const open = state.push(group + '_open', group, 1)
      open.map = tgroupLines = [trToken.map[0], 0]
      if (deferred) {
        // Keep the original markers and the offset of rows starting with
        // empty slots. Attribute filters may change the final cell positions.
        markers = { cells: new Set(), leading: new Map() }
        deferred.set(open, markers)
      } else if (options.rowspan) { upTokens = [] }
    }
    trToken.block = true
    trToken.level = state.level++
    state.tokens.push(trToken)

    /* Push in th/td tokens */
    const mbounds = options.multiline && trToken.meta.mbounds
    // Reuse the blank lines that keep each cell's block maps at their source lines.
    const padding = mbounds ? '\n'.repeat(trToken.map[0]) : ''
    const bounds = trToken.meta.bounds
    let c; let next
    for (c = 0; c < bounds.length - 1; c = next) {
      next = c + 1
      const text = state.src.slice(bounds[c] + 1, bounds[next])
      if (text === '' && !(mbounds && hasMoreText(state.src, mbounds, c))) {
        // There is no cell to extend at the left edge.
        if (markers) markers.leading.set(trToken, next)
        else if (upTokens) upTokens[c] = null
        continue
      }

      // Resolve the entire run of adjacent pipes before committing a ^^.
      // A space between pipes starts a separate (possibly blank) cell.
      while (next + 1 < bounds.length && bounds[next + 1] === bounds[next] + 1) {
        if (mbounds && hasMoreText(state.src, mbounds, next)) break
        if (upTokens) upTokens[next] = null
        next++
      }
      const colspan = next - c
      const content = text.trim()
      const marker = options.rowspan && content === '^^' && !(mbounds && hasMoreText(state.src, mbounds, c))
      if (marker && upTokens && upTokens[c] && (upTokens[c].attrGet('colspan') || 1) === colspan) {
        const above = upTokens[c]
        above.attrSet('rowspan', (above.attrGet('rowspan') || 1) + 1)
        continue
      }

      const cell = state.push(tag + '_open', tag, 1)
      cell.map = trToken.map
      cell.attrs = []
      if (aligns[c]) cell.attrs.push(['style', 'text-align:' + aligns[c]])
      if (wraps[c]) cell.attrs.push(['class', 'extend'])
      if (colspan > 1) cell.attrs.push(['colspan', colspan])
      if (upTokens) upTokens[c] = cell
      if (markers && marker) markers.cells.add(cell)

      /* Multiline. Join the text and feed into markdown-it blockParser. */
      if (mbounds) {
        const lines = [text.trimRight()]
        for (let b = 1; b < mbounds.length; b++) {
          /* Line with N bounds has cells indexed from 0 to N-2 */
          if (c > mbounds[b].length - 2) { continue }
          lines.push(state.src.slice(mbounds[b][c] + 1, mbounds[b][c + 1]).trimRight())
        }
        const blockState = new state.md.block.State(padding + lines.join('\n'), state.md, state.env, [])
        blockState.level = trToken.level + 1
        // Start tokenizing from the actual content (trToken.map[0])
        state.md.block.tokenize(blockState, trToken.map[0], blockState.lineMax)
        for (const part of blockState.tokens) state.tokens.push(part)
      } else {
        const inline = state.push('inline', '', 0)
        inline.content = content
        inline.map = trToken.map
        inline.level = trToken.level + 1
        inline.children = []
      }

      state.push(tag + '_close', tag, -1)
    }

    // A short row also ends any earlier spans in the missing columns.
    if (upTokens && upTokens.length > c) { upTokens.length = c }

    /* Push in tr and thead/tbody closed tokens */
    state.push('tr_close', 'tr', -1)
    if (trToken.meta.grp & 0x01) {
      state.push(group + '_close', group, -1)
      tgroupLines[1] = trToken.map[1]
    }
  }

  state.push('table_close', 'table', -1)
  state.line = end
  return true
}

export default table
