// The attrs provider may clear inline.children while hiding an entire cell.
// Keep the arrays it edits in place, including the removal of parsed suffixes.
// The original inline.content alone cannot distinguish an attribute-only cell.
const observed = Symbol('multimd-table-observed')

export function observeCells (state, policy) {
  const before = policy ? new Map() : null
  const blocks = []
  const tables = []
  for (const token of state.tokens) {
    if (token.type === 'table_open') {
      const meta = token.meta
      tables.push(!token.hidden && meta && meta.sep && Array.isArray(meta.tr))
    } else if (token.type === 'table_close') {
      tables.pop()
    } else if (tables[tables.length - 1] && !token.hidden) {
      if (token.type === 'code_block' || token.type === 'fence' || token.type === 'html_block') {
        blocks.push(token)
      } else if (before && (token.type === 'td_open' || token.type === 'th_open' || token.type === 'inline')) {
        before.set(token, token.children)
      }
    }
  }
  if (blocks.length || (before && before.size)) state[observed] = { before, blocks }
}

function hasContent (tokens, start, end, before) {
  for (let i = start; i < end; i++) {
    const token = tokens[i]
    if (token.type === 'inline') {
      const children = before.get(token)
      if (children && children.some(t => !t.nesting && (t.type === 'image' || t.content.trim()))) return true
    } else if (token.content.trim() || token.type === 'hr' || token.type === 'table_open') return true
  }
  return false
}

function copyMap (map) {
  if (!Array.isArray(map)) return null
  const [start, end] = map
  return Number.isSafeInteger(start) && start >= 0 && Number.isSafeInteger(end) && end > start
    ? [start, end]
    : null
}

export function finishCells (state, policy, cellEnd) {
  const seen = state[observed]
  if (seen) {
    delete state[observed]
    // The dedicated code, fence and HTML renderers bypass renderToken's
    // hidden check. Route only newly hidden blocks through the default rule.
    for (const block of seen.blocks) {
      if (block.hidden) block.type = 'multimd_hidden_block'
    }
  }
  if (!policy) return
  const diagnostics = []
  if (seen) {
    const before = seen.before
    const tokens = state.tokens
    let row
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i]
      if (token.type === 'tr_open') row = null
      if (!token.hidden || (token.type !== 'td_open' && token.type !== 'th_open') || !before.has(token)) continue
      const end = cellEnd(tokens, i, tokens.length)
      if (hasContent(tokens, i + 1, end, before)) {
        if (!row) {
          row = { type: 'table-cell-hidden', reason: 'column-overflow', map: copyMap(token.map), count: 0 }
          diagnostics.push(row)
        }
        row.count++
      }
      i = end
    }
  }
  if (state.env) state.env.multimdTableDiagnostics = diagnostics
  if (policy === 'strict' && diagnostics.length) {
    const error = new Error('Table spans hid non-empty cells outside the available columns.')
    error.name = 'TableDiagnosticError'
    error.code = 'ERR_TABLE_CELL_HIDDEN'
    error.diagnostics = diagnostics
    throw error
  }
}
