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
  readonly pendingSeconds: number;
  readonly failed: boolean;
  readonly filesUnavailable: boolean;
  readonly emptyTitle: string | undefined;
  readonly emptyBody: string;
  readonly confirmSubject: string | undefined;
  readonly onRun: (item: PaletteItem) => void;
  readonly onHover: (item: PaletteItem) => void;
  readonly onRetry: () => void;
  /** 放弃这次扩大搜索，回到当前工作区已经拿到的那批结果。 */
  readonly onNarrowBack: () => void;
}) {
  const confirming = props.confirmSubject !== undefined;
  return (
    <>
      <div className={styles.results} role="listbox" id="palette-listbox" aria-label="搜索结果">
        {confirming ? (
          <PaletteNotice
            kind="confirm"
            title={`归档任务「${props.confirmSubject ?? ''}」？`}
            body="该任务与它的历史记录将从这个工作区中移除，无法恢复；它正在执行时会被中断。它产出的文件不受影响，仍留在「我的文件」中。"
          />
        ) : null}
        {props.failed && !confirming ? (
          <PaletteNotice
            kind="error"
            title="全部工作区的搜索未完成"
            body="后台服务没有响应，本次搜索已停止。当前工作区内匹配的结果仍然可用；您可以重试一次，或在「设置 → 诊断」中查看后台服务状态。"
          >
            <span className={styles.noticeActions}>
              <Button
                type="text"
                htmlType="button"
                className={styles.chip ?? ''}
                data-palette-retry=""
                onClick={props.onRetry}
              >
                重新搜索全部工作区
              </Button>
              <Button
                type="text"
                htmlType="button"
                className={styles.chip ?? ''}
                data-palette-narrow=""
                onClick={props.onNarrowBack}
              >
                只看当前工作区的结果
              </Button>
            </span>
          </PaletteNotice>
        ) : null}
        {props.filesUnavailable && !confirming ? (
          <PaletteNotice
            kind="error"
            title="这个工作区的文件暂时读不到"
            body="后台服务没有答上这个工作区的产物清单，下面只列出当前任务产出的文件。可以重开面板重试，或在「设置 → 诊断」中查看后台服务状态。"
          />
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
        {props.pending && !confirming ? (
          <div data-palette-pending="" className={styles.skeletons}>
            <div className={styles.skeleton} />
            <div className={styles.skeleton} />
            <div className={styles.skeleton} />
            <p className={styles.pendingNote} role="status" aria-live="polite">
              正在搜索全部工作区…已用 {props.pendingSeconds.toFixed(1)} 秒，按 Esc 取消
            </p>
          </div>
        ) : null}
      </div>

      {props.actionsOpen && !confirming ? (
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
