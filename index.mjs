import table from './lib/table.mjs'
import registerTableAttrs from './lib/attrs.mjs'

export default function multimd_table_plugin (md, options) {
  const defaults = {
    multiline: false,
    rowspan: false,
    headerless: false,
    multibody: true,
    autolabel: true
  }
  const opts = Object.assign({}, defaults, options || {})
  if (opts.tableDiagnostics === undefined) opts.tableDiagnostics = false
  if (typeof opts.tableDiagnostics !== 'boolean' && opts.tableDiagnostics !== 'strict') {
    throw new TypeError('tableDiagnostics must be false, true or "strict"')
  }
  opts.prepareSpans = registerTableAttrs(md, opts)
  md.block.ruler.at('table', table.bind(null, opts), { alt: ['paragraph', 'reference'] })
}
