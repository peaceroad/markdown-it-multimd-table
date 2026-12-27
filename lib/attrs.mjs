import table from './table.mjs'
import { observeCells, finishCells } from './diagnostics.mjs'

// Both attrs packages register the same core rule. Check its handling of
// an already merged cell once per installed rule, without attribute syntax,
// filters or access to the document's tokens and environment.
function recalculatesSpans (md, rule) {
  const probe = new md.core.State('|a|b|\n|-|-|\n|x||', md, {})
  const block = new md.block.State(probe.src, md, probe.env, probe.tokens)
  table({}, block, 0, block.lineMax, false)
  rule(probe)
  return probe.tokens.some(t => t.type === 'td_open' && t.hidden)
}

// Keep an inch mark in the visible text out of the delegate's quote scan.
// It still decides whether the suffix is valid and which attributes pass.
function separateSuffix (inline, Token) {
  const children = inline.children
  const tail = children[children.length - 1]
  if (!tail || tail.type !== 'text' || !tail.content.endsWith('}')) return
  const start = tail.content.indexOf(' {')
  if (start < 1 || !tail.content.slice(0, start).includes('"')) return
  const suffix = new Token('text', '', 0)
  suffix.level = tail.level
  suffix.content = tail.content.slice(start)
  tail.content = tail.content.slice(0, start)
  children.push(suffix)
}

function spanSize (value) {
  const size = Number(value)
  return Number.isSafeInteger(size) && size > 0 ? size : 1
}

// Find the end of a direct cell, including any nested block tokens.
function cellEnd (tokens, start, end) {
  const open = tokens[start]
  let i = start + 1
  while (i < end && (tokens[i].level !== open.level || tokens[i].tag !== open.tag || tokens[i].nesting !== -1)) i++
  return i
}

// The delegate has now accepted or rejected the actual attributes. Track
// occupied intervals by their start, keeping only the most recent cell there.
// There is no allocation proportional to the value of a span attribute.
function applySpans (tokens, start, end, width, markers, omit) {
  const level = tokens[start].level
  const columns = new Map()
  let row = 0
  let column = 0
  let explicitUntil = 0
  let adjust = false
  for (let i = start + 1; i < end; i++) {
    const cell = tokens[i]
    if (cell.type === 'tr_open' && cell.level === level + 1) {
      row++
      column = markers ? markers.leading.get(cell) || 0 : 0
      adjust = row < explicitUntil
      continue
    }
    if ((cell.type !== 'td_open' && cell.type !== 'th_open') || cell.level !== level + 2 || cell.hidden) continue

    // An explicit rowspan already occupies its slots. No ^^ is needed there.
    let above = columns.get(column)
    while (above && above.last >= row && column < width) {
      column += above.width
      above = columns.get(column)
    }
    if (adjust && column >= width) {
      const close = cellEnd(tokens, i, end)
      for (let j = i; j <= close; j++) {
        const part = tokens[j]
        part.hidden = true
        if (part.children) part.children = []
      }
      i = close
      continue
    }

    // Unmarked, unstyled cells need only advance the cursor. Do this
    // after checking the occupied columns and suppressing overflow.
    if (!markers && (!cell.attrs || !cell.attrs.length)) {
      column++
      continue
    }
    const colSpan = cell.attrGet('colspan')
    const rowSpan = cell.attrGet('rowspan')
    const requested = spanSize(colSpan)
    const rows = spanSize(rowSpan)
    if (typeof colSpan === 'string' && requested > 1) adjust = true

    // Match the original width, before limiting a conflicting horizontal
    // span. A lone ^^ must never extend just one part of a wider cell.
    if (markers && markers.cells.has(cell) && above && above.last === row - 1 && above.width === requested) {
      above.last = row
      above.cell.attrSet('rowspan', spanSize(above.cell.attrGet('rowspan')) + 1)
      const close = cellEnd(tokens, i, end)
      omit.push({ start: i, end: close + 1 })
      i = close
      column += requested
      continue
    }

    let cols = requested
    if (adjust && cols > 1 && column < width) {
      cols = Math.min(cols, width - column)
      // A rowspan in the middle of a row breaks up its free columns.
      // Stop at the first occupied slot before deciding which cells fit.
      if (row < explicitUntil) {
        for (let offset = 1; offset < cols; offset++) {
          const other = columns.get(column + offset)
          if (other && other.last >= row) {
            cols = offset
            break
          }
        }
      }
      if (cols !== requested) {
        if (cols === 1) cell.attrs.splice(cell.attrIndex('colspan'), 1)
        else cell.attrSet('colspan', typeof colSpan === 'string' ? String(cols) : cols)
      }
    }
    if (markers || rows > 1) columns.set(column, { cell, width: cols, last: row + rows - 1 })
    if (typeof rowSpan === 'string' && rows > 1) explicitUntil = Math.max(explicitUntil, row + rows)
    column += cols
  }
}

// Cheap hints only. The delegate owns the syntax, delimiters and filtering.
function mayChangeSpans (src, rowspan, headerEnd) {
  const vertical = src.includes('rowspan')
  const col = src.indexOf('colspan')
  if (vertical && (col >= 0 || src.includes('||'))) return true
  if (rowspan && (vertical || col >= 0) && src.includes('^^')) return true
  if (col < 0) return false

  // A merged header can have fewer th tokens than source columns. When
  // attrs also spans a body cell, counting th tokens would hide valid data.
  // The document check has no section boundary. Narrow it for each table.
  if (headerEnd === undefined) return src.includes('||') || src.includes('colspan', col + 7)
  if (headerEnd <= 0 || !src.includes('colspan', headerEnd)) return false
  return col < headerEnd || src.slice(0, headerEnd).includes('||')
}

export default function registerTableAttrs (md, { rowspan, multiline, tableDiagnostics: diagnostics }) {
  const mixedTables = new WeakSet()
  const deferred = new WeakMap()
  const ruler = md.core.ruler
  const findAttrs = () => ruler.__rules__ && ruler.__rules__.find(r => r.name === 'curly_attributes')
  // A later installation inserts curly_attributes immediately before linkify.
  const anchor = findAttrs() ? 'curly_attributes' : 'linkify'
  const pending = Symbol('multimd-table-attrs')
  let checked
  let needsLayout

  ruler.before(anchor, 'multimd_table_prepare_attrs', state => {
    if (state.inlineMode) return
    const attrs = findAttrs()
    if (!attrs || !attrs.enabled || !state.src.includes('|')) return
    if (diagnostics || (multiline && state.src.includes('\\\n'))) observeCells(state, diagnostics)
    const mixed = mayChangeSpans(state.src, rowspan)
    if (checked === attrs.fn && !needsLayout && !mixed) return
    const tokens = state.tokens
    const tables = []
    const widths = new Map()
    const paragraphs = []
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i]
      if (token.type === 'table_open') {
        if (checked !== attrs.fn) {
          needsLayout = recalculatesSpans(md, attrs.fn)
          checked = attrs.fn
        }
        if (!needsLayout && !mixed) return
        const mixedTable = mixedTables.has(token)
        const meta = token.meta
        // Keep one entry per table, including foreign nested tables.
        tables.push((needsLayout || mixedTable) && meta && meta.sep && Array.isArray(meta.tr)
          ? { width: meta.sep.aligns.length, mixed: mixedTable }
          : null)
        continue
      }
      const table = token.type === 'table_close' ? tables.pop() : tables[tables.length - 1]
      if (!table) continue
      if (table.mixed && token.type === 'thead_close') widths.set(token, table.width)
      if (token.type === 'tbody_close' && !token.hidden) {
        // Defer only the delegate's body layout. All real td and inline
        // tokens stay available to the normal attribute and filter rules.
        widths.set(token, table.width)
        token.type = 'multimd_tbody_close'
        continue
      }
      if (!needsLayout) continue
      if (token.type === 'inline' && (tokens[i - 1].type === 'td_open' || tokens[i - 1].type === 'th_open')) {
        separateSuffix(token, state.Token)
      } else if (token.type === 'table_close' && tokens[i + 1] && tokens[i + 1].type === 'paragraph_open') {
        const inline = tokens[i + 2]
        if (!inline || inline.type !== 'inline' || !/^\{[^"}\n]*\}[\s\S]+\}$/.test(inline.content)) continue
        // Upstream's table pattern checks only the first and last character.
        // Let the normal paragraph rule consume its own trailing group.
        const children = inline.children
        // After consuming the last line, upstream retries the newly exposed
        // first line. Keep its text literal until the delegate has finished.
        const singleLine = children.length === 3 && children[1].type === 'softbreak' && children[0].type === 'text'
        const first = singleLine ? children[0] : null
        paragraphs.push({ inline, content: inline.content, first })
        inline.content = ' ' + inline.content
        if (first) first.type = 'text_special'
      }
    }
    if (widths.size || paragraphs.length) state[pending] = { widths, paragraphs }
  })

  function finishLayout (state) {
    const { widths, paragraphs } = state[pending]
    delete state[pending]
    for (const { inline, content, first } of paragraphs) {
      inline.content = content
      if (first && first.type === 'text_special') first.type = 'text'
    }
    if (!widths.size) return
    const stack = []
    const tokens = state.tokens
    const omit = []
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i]
      if (token.type === 'tbody_open' || token.type === 'thead_open') stack.push(i)
      if (token.type !== 'multimd_tbody_close' && token.type !== 'tbody_close' && token.type !== 'thead_close') continue
      const start = stack.pop()
      const width = widths.get(token)
      if (width === undefined) continue
      if (token.type === 'multimd_tbody_close') token.type = 'tbody_close'
      if (width) applySpans(tokens, start, i, width, deferred.get(tokens[start]), omit)
    }
    if (!omit.length) return
    // Nested sections finish first. Compact disjoint marker ranges in
    // document order, leaving the prefix and the array identity intact.
    omit.sort((a, b) => a.start - b.start)
    let read = omit[0].start
    let write = read
    for (const { start, end } of omit) {
      while (read < start) tokens[write++] = tokens[read++]
      read = end
    }
    while (read < tokens.length) tokens[write++] = tokens[read++]
    tokens.length = write
  }

  ruler.after(anchor, 'multimd_table_finish_attrs', state => {
    if (state[pending]) finishLayout(state)
    if (diagnostics || multiline) finishCells(state, diagnostics, cellEnd)
  })

  // Other tables, including ones parsed without attrs, finish in the block rule.
  return (src, table, headerEnd) => {
    if (!mayChangeSpans(src, rowspan, headerEnd)) return null
    const attrs = findAttrs()
    if (!attrs || !attrs.enabled) return null
    mixedTables.add(table)
    return rowspan && src.includes('^^') ? deferred : null
  }
}
