import MarkdownIt = require("markdown-it");
interface Options {
  multiline: boolean;
  rowspan: boolean;
  headerless: boolean;
  multibody: boolean;
  autolabel: boolean;
  tableDiagnostics: boolean | "strict";
}
declare function multimd_table_plugin(
  md: MarkdownIt.MarkdownIt,
  options?: Partial<Options>,
): void;
declare namespace multimd_table_plugin {
  interface TableDiagnostic {
    type: "table-cell-hidden";
    reason: "column-overflow";
    map: [number, number] | null;
    count: number;
  }
  interface TableDiagnosticError extends Error {
    name: "TableDiagnosticError";
    code: "ERR_TABLE_CELL_HIDDEN";
    diagnostics: TableDiagnostic[];
  }
}
export = multimd_table_plugin;
