import type { GenUiCell, GenUiNode } from '../types.js';
import type { GenUiRuntime } from './ui-state.js';

export function GenUiTable({
  node,
  runtime,
  path,
}: {
  node: Extract<GenUiNode, { type: 'table' }>;
  runtime: GenUiRuntime;
  path: string;
}) {
  const sortKey = `${path}:sort`;
  const directionKey = `${path}:descending`;
  const column = Number(runtime.state.local[sortKey] ?? -1);
  const descending = Boolean(runtime.state.local[directionKey]);
  const rows = [...node.rows];
  if (column >= 0) {
    rows.sort((left, right) => compareCells(left[column], right[column]) * (descending ? -1 : 1));
  }
  const sort = (index: number) => {
    runtime.updateLocal(directionKey, index === column && !descending);
    runtime.updateLocal(sortKey, index);
  };
  const direction = descending ? 'descending' : 'ascending';
  return (
    <div className="genui-table-scroll" tabIndex={0} role="region" aria-label="数据表格">
      <table>
        <thead>
          <tr>
            {node.columns.map((name, index) => (
              <th key={index} scope="col" aria-sort={index === column ? direction : 'none'}>
                <button type="button" disabled={runtime.disabled} onClick={() => sort(index)}>
                  {name}
                  {index === column && (
                    <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12">
                      <path
                        d={descending ? 'M3 4.5 6 7.5 9 4.5' : 'M3 7.5 6 4.5 9 7.5'}
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.5"
                      />
                    </svg>
                  )}
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, rowIndex) => (
            <tr key={rowIndex}>
              {row.map((value, cellIndex) => (
                <td key={cellIndex}>{value === null ? '—' : String(value)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function compareCells(left: GenUiCell | undefined, right: GenUiCell | undefined): number {
  if (typeof left === 'number' && typeof right === 'number') {
    return left - right;
  }
  return String(left ?? '').localeCompare(String(right ?? ''), 'zh-CN', { numeric: true });
}
