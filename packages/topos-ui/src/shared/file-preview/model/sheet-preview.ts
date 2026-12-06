/**
 * 表格预览的数据那一半：工作簿 → 每个工作表的前若干行。
 *
 * SheetJS 体积不小，**只在真的打开一份表格时才加载**（{@link loadSheetPages}）；
 * 首屏与其它预览档都不背它。
 */
type XlsxModule = typeof import('xlsx');
type WorkSheet = import('xlsx').WorkSheet;

/** 每个工作表最多画多少行。超过时预览明确说出少画了多少，并指向默认应用。 */
export const SHEET_PREVIEW_ROW_LIMIT = 500;

export interface SheetCell {
  readonly text: string;
  /** 数值单元格右对齐，读表时一列数字才对得齐。 */
  readonly numeric: boolean;
}

export interface SheetPage {
  readonly name: string;
  readonly rows: readonly (readonly SheetCell[])[];
  /** 这个工作表一共有多少行；大于 `rows.length` 即被截断。 */
  readonly totalRows: number;
}

const EMPTY_CELL: SheetCell = { text: '', numeric: false };

function pageOf(xlsx: XlsxModule, name: string, sheet: WorkSheet | undefined): SheetPage {
  const ref = sheet?.['!ref'];
  if (sheet === undefined || ref === undefined) {
    return { name, rows: [], totalRows: 0 };
  }
  const shown = xlsx.utils.decode_range(ref);
  // 读入时按行数截断，`!fullref` 记着原表的完整范围；没截断时它不存在。
  const full = xlsx.utils.decode_range((sheet['!fullref'] as string | undefined) ?? ref);
  const rows: SheetCell[][] = [];
  for (let row = shown.s.r; row <= shown.e.r; row += 1) {
    const cells: SheetCell[] = [];
    for (let column = shown.s.c; column <= shown.e.c; column += 1) {
      const cell = sheet[xlsx.utils.encode_cell({ r: row, c: column })] as
        import('xlsx').CellObject | undefined;
      if (cell === undefined) {
        cells.push(EMPTY_CELL);
        continue;
      }
      const text = cell.w ?? (cell.v === undefined || cell.v === null ? '' : String(cell.v));
      cells.push({ text, numeric: cell.t === 'n' });
    }
    rows.push(cells);
  }
  return { name, rows, totalRows: full.e.r - full.s.r + 1 };
}

/** 只读单元格的显示值，不求公式、不取富文本 HTML：预览里不该有任何可执行的东西。 */
export function sheetPagesOf(xlsx: XlsxModule, bytes: Uint8Array): SheetPage[] {
  const book = xlsx.read(bytes, {
    type: 'array',
    sheetRows: SHEET_PREVIEW_ROW_LIMIT,
    cellFormula: false,
    cellHTML: false,
    dense: false,
  });
  return book.SheetNames.map((name) => pageOf(xlsx, name, book.Sheets[name]));
}

export async function loadSheetPages(bytes: Uint8Array): Promise<SheetPage[]> {
  const xlsx = await import('xlsx');
  return sheetPagesOf(xlsx, bytes);
}
