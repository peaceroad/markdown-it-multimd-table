# p7d changes and compatibility

`@peaceroad/markdown-it-multimd-table` is based on
[markdown-it-multimd-table 4.2.3](https://github.com/redbug312/markdown-it-multimd-table/tree/a5b1277bab21677ccd5a77b4766a5d7f3b4cd3fa).
The [README](../README.md) covers the shared syntax. The scoped package is
built from the `package-p7d` branch.

The fork supports markdown-it 15 and keeps the end of the header in the
token stream when a header row spans multiple source lines. The published
`4.2.3-p7d.3` includes those fixes. The current branch also checks
[span boundaries](#spans-and-optional-attributes), handles
[both attrs providers](#comparing-attrs-providers) and can
[report hidden content](#reporting-hidden-content). These additions are
absent from the published `4.2.3-p7d.3` package.

## Quick start

```sh
npm install markdown-it @peaceroad/markdown-it-multimd-table
```

```js
import MarkdownIt from 'markdown-it'
import table from '@peaceroad/markdown-it-multimd-table'

const md = new MarkdownIt().use(table, {
  headerless: true,
  rowspan: true,
  multiline: true
})

const source = [
  '| --- | --- | --- |',
  '| d || f |',
  '| ^^ || h |'
].join('\n')

console.log(md.render(source))
```

CommonJS applications can use `require('@peaceroad/markdown-it-multimd-table')`.
The plugin replaces the `table` block rule. Use `md.render()` or `md.parse()`
for a document. Inline parsing alone does not run a block rule.

### Options at a glance

- `multiline` defaults to `false`. A final backslash joins physical lines
  into a logical row when enabled.
- `rowspan` defaults to `false`. Enable it for vertical `^^` markers.
  Adjacent pipes work with either setting.
- `headerless` defaults to `false`. Enable it to start a table with a
  separator followed by a body row.
- `multibody` defaults to `true`. A single blank line between body rows
  starts another `tbody`.
- `autolabel` defaults to `true`. A caption can supply its own ID.
- `tableDiagnostics` defaults to `false`. Use `true` or `'strict'` to
  [report hidden content](#reporting-hidden-content).

## Spans and optional attributes

Adjacent pipes extend the cell on their left. A space between pipes
creates a separate blank cell. With `rowspan: true`, `^^` continues a cell
only when its start column and width match the row immediately above.
With `headerless: true` and `rowspan: true`, this creates a two-by-two
cell for `d`.

```md
| --- | --- | --- |
| d || f |
| ^^ || h |
```

- Use `| d | | f |` followed by `| g | ^^ | h |` for a blank cell two rows high.
- After `| d || f |`, both `| g | ^^ | h |` and `| ^^ | g | h |` keep `^^`
  as text. The first marker is inside the span and the second is too narrow.
- After `| d | e | f |`, `| ^^ || h |` keeps a two-column cell containing
  `^^`. A wider marker cannot combine two different cells above it.

A short row ends continuations in its missing columns. Each header and
body starts fresh. With `multiline: true`, text on later lines of a cell
is preserved. A trailing backslash cannot join rows across a separator
or body boundary.

### Adding attributes

Install and register one attrs provider to use `{colspan=2}`, `{rowspan=2}`
or `{#report}`. Both `@peaceroad/markdown-it-attrs@5.0.1-p7d.2` and
`markdown-it-attrs@5.0.1` work before or after the table plugin in the
tested setup. The selected provider parses attributes and applies its
filters. Without a provider, braces in a cell remain ordinary text.

Ordinary pipe spans are resolved during block parsing. When explicit
spans can affect a merge, the plugin checks the final positions after
attribute processing. For example, `| d {colspan=2} | f |` followed by
`| ^^ || h |` produces the same rectangle if the filter accepts `colspan`.
An explicit `rowspan` reserves its columns without any `^^` placeholders.
In `| a | b {rowspan=2} | c |` followed by `| x || y |`, the horizontal
span stops before the occupied middle column, leaving `x` and `y` visible.

```js
import MarkdownIt from 'markdown-it'
import table from '@peaceroad/markdown-it-multimd-table'
import attrs from '@peaceroad/markdown-it-attrs'

const md = new MarkdownIt()
  .use(table, { headerless: true, rowspan: true, multibody: true })
  .use(attrs)
```

To use upstream attrs, replace just the attrs import with
`import attrs from 'markdown-it-attrs'`. With either provider the
following table has two visible cells and the ID `report`.

```md
| --- | --- | --- |
| a {colspan=2} | b | **extra** |
{#report}
```

### Checking the width under a merged header

```md
| A || B |
| --- | --- | --- |
| x {colspan=2} | **y** | **extra** |
```

The separator defines three columns. Although there are only two header
cells, `y` occupies the third column. The same applies when the first
header row is `| A {colspan=2} | B |`. The parser keeps the accepted
attributes on their original cells and suppresses the entire overflow
cell. Each body starts its own row-span calculation.

When using `@peaceroad/markdown-it-table-ex`, register both table plugins
once in either order. The block parser builds the rows. After attrs,
table-ex can convert the visible first column to row headers and group
the column labels. A wrapper keeps its own class. In the preceding
`{#report}` example the ID goes on the table.

### Reporting hidden content

Set `tableDiagnostics: true` to find rows where a span hides a cell with
content. The plugin preserves the HTML output and records the findings
in `env.multimdTableDiagnostics`. Your application decides how to log them.

```js
import MarkdownIt from 'markdown-it'
import table from '@peaceroad/markdown-it-multimd-table'
import attrs from '@peaceroad/markdown-it-attrs'

const md = new MarkdownIt().use(table, { tableDiagnostics: true }).use(attrs)
const env = {}
const source = [
  '| A || B |',
  '| --- | --- | --- |',
  '| x {colspan=2} | **y** | **extra** |'
].join('\n')

const html = md.render(source, env)
for (const { map, count } of env.multimdTableDiagnostics) {
  const where = map ? 'Line ' + (map[0] + 1) : 'Table'
  console.warn(where, 'hidden cells with content', count)
}
```

The example logs one hidden cell on line 3. Both supported attrs providers
give the same result. The array contains one entry per affected logical row.

```js
[{ type: 'table-cell-hidden', reason: 'column-overflow', map: [2, 3], count: 1 }]
```

- `false` (default) leaves the diagnostic field untouched.
- `true` replaces the field with a fresh array for each `parse`, `parseInline`,
  `render` or `renderInline`. A clean document produces `[]`.
- `'strict'` records all affected rows, then throws before rendering if the
  array is nonempty. Check `error.code === 'ERR_TABLE_CELL_HIDDEN'`.
  The `TableDiagnosticError` has the same array in `error.diagnostics`,
  even when you omit the `env` argument. Other option values are rejected
  at registration.

`map` copies the row's zero-based line range with an exclusive end. It is
`null` when no valid range is available. `count` excludes blank cells and
cells containing only consumed attributes. A hidden image counts even
when its alt text is empty. Reports omit cell text, URLs, HTML and tokens.

This check covers content hidden during span layout. It accepts short
rows, visible extra cells, literal `^^` markers and normal continuations.
A span that is shortened without hiding any content produces no report.
Without an active attrs provider the check returns an empty array.
The plugin never writes to the console.

### Comparing attrs providers

The following cases use markdown-it `15.2.1`, three columns, default
attribute delimiters and no filters. The middle columns show the published
MultiMarkdown `4.2.3-p7d.3` with one provider at a time. The last column
shows the current source with either provider. For the first case, use
`| e | 5 ||` below a three-column header.

| Case | @peaceroad/markdown-it-attrs 5.0.1-p7d.2 | markdown-it-attrs 5.0.1 (upstream) | Current source with either |
| --- | --- | --- | --- |
| Final implicit span on `5` | Keeps `5` | Hides `5` | Keeps `5` across two columns |
| Headerless row with `a {colspan=2}` | Hides `extra` | Shows `extra` | Keeps `a` and `b`, hides `extra` |
| Merged header and `x {colspan=2}` | Hides both `y` and `extra` | Keeps `y`, hides `extra` | Keeps bold `y`, hides `extra` |
| Cell containing `27" monitor {.wide}` | Adds `wide` to the cell | Leaves `{.wide}` in the text | Adds `wide` to the cell |
| Two lines `{.one}` then `{.two}` after a table | Leaves a paragraph | Adds `one` to the table and drops the paragraph | Keeps `<p class="two">{.one}</p>` |
| `{rowspan=9}` in the first of two one-row bodies | No callback | Calls `errorHandler` for `tables tbody calculate` | No callback, the next body starts fresh |

The two-line case gives the same result with or without a blank line
before the first group. To apply both classes to the table, write
`{.one .two}` on one line. The examples describe these specific table
inputs. Other blocks follow the installed provider's rules.

### Upstream compatibility

Upstream `markdown-it-attrs@5.0.1` can count an implicit merge twice. On the first table, the
plugin checks the registered attrs rule on an isolated merged cell. If
the rule hides that cell, MultiMarkdown handles body layout after attrs
has processed the cells. It accounts for implicit merges and the spans
accepted by attrs, starting fresh in each body. A hidden overflow cell
emits neither its text nor its inline markup.

MultiMarkdown also separates a suffix after an inch mark and protects
two-line attribute paragraphs when using the default braces. The attrs
provider still decides which attributes pass its filters.

## Multiple headers and bodies

```md
| | Grouping ||
First Header | Second Header | Third Header |
-------------|:-------------:|-------------:|
Content | *Long Cell* ||
Content | **Cell** | Cell |

New section | More | Data |
And more | With an escaped '\|' ||
[Prototype table]
```

The two rows before the separator form one `thead`. The blank line starts
a second `tbody`. The caption is the first child of the table. A caption
written after the body gets `style="caption-side: bottom"`. Column
alignment uses the `text-align` style. Use a single backslash before a
literal pipe in Markdown.

### Multibody

With `multibody: true`, a blank line followed by more data starts a new
body in the same table. Use two blank lines to separate independent
tables. With `multibody: false`, one blank line ends the table.

### Autolabel

With `autolabel: true`, `[Sales 2026]` gives the caption
`id="sales2026"`. With `autolabel: false`, that caption has no ID.
An explicit label such as `[Sales 2026][sales]` gives the caption
`id="sales"` in either mode. To give the table its own ID, use a
separate attribute line with an attrs provider.

## Development

`npm test` runs the parser fixtures, all 32 combinations of the five
syntax options, the diagnostic policies, the span regressions and the
attribute integration suite. The suite tests both registration orders of
attrs and MultiMarkdown and also runs without attrs. It exercises table-ex,
strong-ja and CJK line handling. If both table plugins change, check a
consumer with both new packages installed.

The build tools include Rollup 5 and require Node.js 22.22.0 or later
and npm 10.9.3 or later. `npm run test:package` builds and checks the
packed ESM, CommonJS and TypeScript entry points. Packing rebuilds
`dist/`. Use a temporary copy to preserve existing build output.
