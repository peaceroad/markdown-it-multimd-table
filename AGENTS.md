# AGENTS.md

## Scope

This repository builds `@peaceroad/markdown-it-multimd-table`. The public
plugin in `index.mjs` replaces markdown-it's `table` block rule. Keep the
browser runtime independent of Node.js and of the optional companion plugins.
Use LF for text files.

## Fork documentation

- Follow the upstream README structure. Limit edits to package identity,
  working installation examples, clear corrections and one direct link
  to the [p7d guide](docs/p7d.md) on the `package-p7d` branch. The link
  in the README must also work from npm.
- Document fork-specific features, compatibility examples, diagnostics
  and release differences in `docs/p7d.md`. Keep it in the package
  inventory. JSDoc writes to `docs/` too. Ignore generated files and
  check that building the docs preserves the guide.

## Parsing and source positions

- The syntax options are `multiline`, `rowspan`, `headerless` (off by
  default), `multibody` and `autolabel` (on by default). The separate
  `tableDiagnostics` policy defaults to `false`. Keep `index.d.ts`, the
  p7d guide and the option tests in sync.
- `lib/table.mjs` shares the two grammars for single and multiple bodies.
  Matchers, actions and row data belong to an individual block parse.
  Keep a pipe-free caption eligible as the first line.
- A silent paragraph or reference probe can stop at an accepting state
  once a separator and a real row are known. A separator alone cannot
  establish a table. Do not push tokens, advance `state.line` or change
  `eMarks` in a probe. The normal parse still consumes the entire table.
- A rejected separator can supply its pipe positions to the header
  matcher on that line. A continuation backslash affects only the final
  boundary. Exercise trailing pipes, trailing spaces, escaped pipes and
  rows without a final pipe.
- Preserve `table_open.meta.sep`, `cap`, `tr`, logical row maps and the
  levels of cell blocks. Finish a pending multiline row at a separator
  or body boundary. A bottom caption is emitted before the sections with
  `caption-side: bottom`. Its optional ID belongs to the caption.

## Cell layout

- Adjacent pipes extend the cell on the left. A space between pipes
  creates a separate blank cell. Resolve the full horizontal run before
  accepting a raw `^^`. Match the start and width of the previous logical
  row in the same section. Leave a conflicting marker as text. Never
  discard content from a continuation line.
- Clear covered positions and end missing positions after short rows.
  Reset at every `thead` and `tbody`. A valid marker extends the original
  cell and contributes no cell tokens of its own.
- `lib/attrs.mjs` integrates the one attrs provider selected by the host.
  Do not install a provider or parse attribute syntax here. The block
  rule records candidates only. Resolve mixed spans using the attributes
  that survived the provider's filters.
- Both providers use `curly_attributes`. The compatibility probe uses a
  separate state and tests the installed rule once per function. Recheck
  the rule lookup, late installation, enable/disable and registration
  order on markdown-it or attrs upgrades.
- Preparation temporarily protects affected body closers from the
  provider's span calculation. Finish restores the original token types
  even for zero columns. Use the separator width when a merged header
  has fewer cells than columns and the body contains explicit spans.
  Avoid writing synthetic column counts or reviving hidden cells.
- An explicit rowspan reserves its slots. Limit a crossing horizontal
  span at the next occupied column before hiding any overflow. Hide the
  complete surplus cell, including inline children and nested blocks.
  Compact accepted marker ranges in source order, preserving the token
  array and its untouched prefix.

## Hidden cells and diagnostics

- `tableDiagnostics` is a separate policy. Its default `false` leaves
  `env.multimdTableDiagnostics` untouched. With `true` or `'strict'`,
  publish a fresh array on every core parse, including inline and
  table-free documents. In strict mode publish all rows before throwing
  `ERR_TABLE_CELL_HIDDEN`. Leave logging to the caller.
- `lib/diagnostics.mjs` observes visible cells before delegation and
  checks visibility after span layout. Keep references local to the
  current core state. An attrs rule can empty child text when consuming
  a suffix, then replace the whole child array when hiding the cell.
  Never infer lost content from raw `inline.content` alone.
- Report only newly hidden cells with content. Group by logical row,
  copy only valid numeric maps and keep source, URLs, HTML and tokens
  out of diagnostics. A short row or a rejected marker alone is valid.
- Markdown-it's dedicated code, fence and HTML renderers can ignore
  `hidden`. Keep newly hidden multiline blocks on the default hidden
  path even with diagnostics disabled. Preserve visible blocks and
  leave the host's renderer rules intact.

## Verification

- `npm test` runs the fixture suite and direct assertions with coverage.
  `test/flows.mjs` covers recognition and all 32 syntax option combinations.
  `test/spans.mjs` covers row and section boundaries.
  `test/attributes.mjs` covers both providers and table-ex integration.
  `test/diagnostics.mjs` covers both providers, strict failures, env
  reuse, nested renders and suppression of multiline blocks.
  Run `npx --no-install eslint . --ignore-pattern docs` for lint.
- Check HTML, token types, visibility, maps, attribute owners and
  `errorHandler` calls. Test without attrs and with each provider alone
  in both installation orders. Include table-ex, strong-ja and CJK line
  handling after attributes. Test the two working repositories together
  when changing a shared token contract.
- On attrs upgrades, verify the
  [attrs comparison](docs/p7d.md#comparing-attrs-providers) against the
  published parser and the working source separately. Capture callbacks
  even when the HTML matches. Check that enabling diagnostics preserves
  tokens and HTML, and that a clean render clears only this plugin's own
  reports.
- Measure silent probes separately from full parsing and rendering.
  Compare identical inputs in alternating order and use structural
  counters in regression tests instead of elapsed-time thresholds.
- `npm run build` and `npm pack` rebuild `dist/`. Use a temporary copy
  if existing output needs to be preserved. `npm run test:package`
  verifies the tarball inventory and ESM, CommonJS and TypeScript
  consumers. Check browser bundles when changing runtime logic.
