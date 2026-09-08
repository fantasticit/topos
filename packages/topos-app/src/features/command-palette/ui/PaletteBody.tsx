import { Button } from 'antd';

import type { PaletteGroup, PaletteItem } from '../model/palette-types.js';
import styles from './command-palette.module.css';
import { PaletteGroups, PaletteNotice, PaletteRow } from './PaletteRows.js';

/**
 * 面板的下半截：结果区、行内动作表、吸底区、页脚。
 *
 * **与容器分开**，理由与 `palette-keys.ts` 一样是那道 `complexity` 闸：状态、键盘、
 * 渲染三件事挤在一个函数里，那个函数就再也读不动了。这一层不持有任何状态。
 */
export function PaletteBody(props: {
  readonly listed: readonly PaletteGroup[];
  readonly pinned: readonly PaletteItem[];
  readonly actionRows: readonly PaletteItem[];
  readonly actionsOpen: boolean;
  readonly activeId: string | undefined;
  readonly now: number;
  readonly needle: string;
  readonly pending: boolean;
  readonly failed: boolean;
  readonly emptyTitle: string | undefined;
  readonly emptyBody: string;
  readonly confirmSubject: string | undefined;
  readonly onRun: (item: PaletteItem) => void;
  readonly onHover: (item: PaletteItem) => void;
  readonly onRetry: () => void;
}) {
  const confirming = props.confirmSubject !== undefined;
  return (
    <>
      <div className={styles.results} role="listbox" id="palette-listbox" aria-label="搜索结果">
        {confirming ? (
          <PaletteNotice
            kind="confirm"
            title={`归档任务「${props.confirmSubject ?? ''}」？`}
            body="归档后它不再出现在任务列表与本面板的结果中，历史记录仍保留在工作区内，可在「工作区」页面重新打开。"
          />
        ) : null}
        {props.failed && !confirming ? (
          <PaletteNotice
            kind="error"
            title="全部工作区的搜索未完成"
            body="后台服务没有响应，本次搜索已停止。当前工作区内匹配的结果仍然可用；您可以重试一次，或在「设置 → 诊断」中查看后台服务状态。"
          >
            <Button
              type="text"
              htmlType="button"
              className={styles.chip ?? ''}
              data-palette-retry=""
              onClick={props.onRetry}
            >
              重新搜索全部工作区
            </Button>
          </PaletteNotice>
        ) : null}
        {props.emptyTitle === undefined || confirming ? null : (
          <PaletteNotice kind="empty" title={props.emptyTitle} body={props.emptyBody} />
        )}
        {confirming ? null : (
          <PaletteGroups
            groups={props.listed}
            activeId={props.activeId}
            now={props.now}
            needle={props.needle}
            onRun={props.onRun}
            onHover={props.onHover}
          />
        )}
        {props.pending ? (
          <div data-palette-pending="" className={styles.skeletons}>
            <div className={styles.skeleton} />
            <div className={styles.skeleton} />
            <div className={styles.skeleton} />
          </div>
        ) : null}
      </div>

      {props.actionsOpen ? (
        <div className={styles.actions} data-palette-actions="">
          <PaletteRows
            items={props.actionRows}
            activeId={props.activeId}
            now={props.now}
            onRun={props.onRun}
            onHover={props.onHover}
          />
        </div>
      ) : null}

      {confirming || props.actionsOpen || props.pinned.length === 0 ? null : (
        <div className={styles.pinned}>
          <PaletteRows
            items={props.pinned}
            activeId={props.activeId}
            now={props.now}
            onRun={props.onRun}
            onHover={props.onHover}
          />
        </div>
      )}
    </>
  );
}

function PaletteRows(props: {
  readonly items: readonly PaletteItem[];
  readonly activeId: string | undefined;
  readonly now: number;
  readonly onRun: (item: PaletteItem) => void;
  readonly onHover: (item: PaletteItem) => void;
}) {
  return (
    <>
      {props.items.map((item) => (
        <PaletteRow
          key={item.id}
          item={item}
          active={item.id === props.activeId}
          now={props.now}
          onRun={props.onRun}
          onHover={props.onHover}
        />
      ))}
    </>
  );
}
