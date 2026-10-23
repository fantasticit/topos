import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import type { TableColumnsType } from 'antd';

import { PANE_RESIZE_KEY_STEP } from '@topos/ui/shared/ui/use-pane-resize.js';
import type { LibraryTreeNode } from '../model/library-tree.js';
import styles from './app-library.module.css';

/**
 * 「名称」那一列缺省多宽。**导出是为了让用例说得出"拖之前是多少"**——写死一个数在
 * 用例里，改了列宽定义它就变成一条谎话。
 */
export const NAME_COLUMN_WIDTH = 210;

/**
 * 一列最窄到多少。
 *
 * 下限存在的理由不是审美：拖到 0 或负数的列在表格里会塌成一条看不见的缝，而用户此后
 * 再也抓不住那根分隔条——那是一个**做不回去**的状态。64 是"还看得见表头那两个字"。
 */
export const LIBRARY_COLUMN_MIN_WIDTH = 64;

/**
 * 一列最宽到多少。
 *
 * 这一档不是硬约束（表格本来就横向可滚），它的作用是给读屏一个**说得出口的**
 * `aria-valuemax`：一个没有上界的 `separator` 报不出"还能拖多远"。
 */
export const LIBRARY_COLUMN_MAX_WIDTH = 640;

/**
 * 表头上那几根可拖的分隔条。
 *
 * ## 为什么不走 antd 的 `components.header.cell`
 *
 * 那条路要替换掉 rc-table 的表头单元格，并且把自定义属性从 `onHeaderCell` 里
 * 穿过去——而 `onHeaderCell` 的返回类型是 `HTMLAttributes`，多带一个回调就得靠
 * 强制转型绕开类型检查。分隔条本来就是**绝对定位在 `th` 上的一个元素**
 *（antd 的表头单元格自带 `position: relative`，它的列分隔线就画在那上面），
 * 放进 `title` 里得到的 DOM 与替换单元格一模一样，却不必动 rc-table 的内部约定。
 *
 * ## 为什么拖出来的宽度不落盘
 *
 * 与预览区那根分隔条同一条裁决（`openspec/changes/topos-transcript-preview-resize`
 * 的「未决问题」）：**要真正记住得先决定存在哪一层作用域**（用户级还是工作区级），
 * 那是另一件事。在此之前两根拖条的记忆范围必须一样——一根跨启动记得住、另一根不记得，
 * 用户没有任何办法预期下一次打开会是什么样。
 *
 * 状态挂在这一页上，所以**搜索、翻页、切类型、开关预览都不会把宽度弹回去**
 *（表格自己会按 `hierarchyKey` 重挂，宽度不能跟着它走）；关掉整页再回来才回到缺省。
 */
export function useResizableLibraryColumns(
  columns: TableColumnsType<LibraryTreeNode>,
): TableColumnsType<LibraryTreeNode> {
  const [widths, setWidths] = useState<Readonly<Record<string, number>>>({});
  const resizeTo = useCallback((key: string, next: number) => {
    setWidths((current) => ({
      ...current,
      [key]: Math.max(LIBRARY_COLUMN_MIN_WIDTH, Math.min(LIBRARY_COLUMN_MAX_WIDTH, next)),
    }));
  }, []);
  return useMemo(
    () =>
      columns.map((column) => {
        const key = String(column.key ?? '');
        const title = column.title;
        const base = typeof column.width === 'number' ? column.width : NAME_COLUMN_WIDTH;
        const width = widths[key] ?? base;
        /*
         * **没有标题的那一列不挂分隔条。** 行末那一列只放动作图标，它的右边界就是
         * 表格的右边界——那里没有"下一列"可以让出宽度，而且读屏也没有名字可报
         *（`control/rules/user-facing-copy.md`：不许把 `reveal` 这种内部标识念给用户听）。
         */
        if (typeof title !== 'string' || title === '') {
          return column;
        }
        return {
          ...column,
          width,
          title: (
            <span className={styles.headCell}>
              <span className={styles.headLabel}>{title as ReactNode}</span>
              <ColumnResizeHandle
                columnKey={key}
                label={`调整「${title}」列宽`}
                width={width}
                onResize={resizeTo}
              />
            </span>
          ),
        };
      }),
    [columns, widths, resizeTo],
  );
}

/**
 * 一根列分隔条。手势与键盘**照搬面板那根**（`use-pane-resize.tsx`）：指针按下捕获、
 * 移动跟手、`←`/`→` 走同一个步进、`Home`/`End` 到两端。
 *
 * 方向与那根相反是对的：面板在分隔条**右边**，所以往左拖是变宽；列在分隔条**左边**，
 * 往右拖才是变宽。两处共同的那一条是「线跟着手走」，不是「某个方向固定变宽」。
 */
function ColumnResizeHandle(props: {
  readonly columnKey: string;
  readonly label: string;
  readonly width: number;
  readonly onResize: (key: string, next: number) => void;
}) {
  const start = useRef<{ pointerId: number; x: number; width: number } | null>(null);
  const { columnKey, onResize, width } = props;
  return (
    <span
      className={styles.columnResizeHandle}
      role="separator"
      aria-label={props.label}
      aria-orientation="vertical"
      aria-valuemin={LIBRARY_COLUMN_MIN_WIDTH}
      aria-valuemax={LIBRARY_COLUMN_MAX_WIDTH}
      aria-valuenow={width}
      data-library-column-resize={columnKey}
      tabIndex={0}
      onClick={(event) => {
        // 分隔条落在表头里：不拦的话一次拖动顺带触发表头自己的点击（排序、全选）。
        event.stopPropagation();
      }}
      onPointerDown={(event) => {
        // 不拦的话这一拖会把表头的文字一起选中（`touch-action` 只挡触摸手势）。
        event.preventDefault();
        event.stopPropagation();
        start.current = { pointerId: event.pointerId, x: event.clientX, width };
        event.currentTarget.setPointerCapture?.(event.pointerId);
      }}
      onPointerMove={(event) => {
        const from = start.current;
        if (from !== null && from.pointerId === event.pointerId) {
          onResize(columnKey, from.width + event.clientX - from.x);
        }
      }}
      onPointerUp={(event) => {
        if (start.current?.pointerId === event.pointerId) {
          start.current = null;
          event.currentTarget.releasePointerCapture?.(event.pointerId);
        }
      }}
      onPointerCancel={() => {
        start.current = null;
      }}
      onKeyDown={(event) => {
        if (event.key === 'ArrowRight') {
          event.preventDefault();
          onResize(columnKey, width + PANE_RESIZE_KEY_STEP);
        } else if (event.key === 'ArrowLeft') {
          event.preventDefault();
          onResize(columnKey, width - PANE_RESIZE_KEY_STEP);
        } else if (event.key === 'Home') {
          event.preventDefault();
          onResize(columnKey, LIBRARY_COLUMN_MIN_WIDTH);
        } else if (event.key === 'End') {
          event.preventDefault();
          onResize(columnKey, LIBRARY_COLUMN_MAX_WIDTH);
        }
      }}
    />
  );
}
