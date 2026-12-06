import { Fragment, useState, type KeyboardEvent, type ReactNode } from 'react';

import { type RailEntry } from '@/features/conversation/model/transcript/process-rail.js';
import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import {
  ProcessEvidence,
  hasProcessDetail,
  processState,
} from '@/features/conversation/ui/transcript/ProcessCard.js';
import styles from '@/features/conversation/ui/transcript/process-rail.module.css';

type ActionEntry = Extract<RailEntry, { kind: 'action' }>;

/**
 * 处理记录导轨的**一行一行动作**（U02）。
 *
 * 每行是一个动作档：标题 + 并进来的各成员摘要（以 ` · ` 相连）+ 只在偏离缺省时才有的
 * 行尾标记。点一行（或 `Enter` / `Space`）就地展开证据，同时只开一条；`↑` `↓` 在可展开
 * 的行之间移动焦点，焦点始终留在行上。
 *
 * 开合状态由上层（`TurnProcessSummary`）持有：头部的「跳到失败步骤」也要能打开某一行。
 */
export interface RailOpenState {
  readonly openKey: string | undefined;
  /** 正在收起、等收起动画放完才卸载的那一条证据。 */
  readonly leavingKey: string | undefined;
  readonly toggle: (key: string) => void;
  readonly settle: () => void;
}

const ARROW_STEPS: Readonly<Record<string, number>> = { ArrowDown: 1, ArrowUp: -1 };

function moveFocus(event: KeyboardEvent<HTMLElement>): boolean {
  const step = ARROW_STEPS[event.key];
  const rail = event.currentTarget.closest('[data-rail-lines]');
  if (step === undefined || rail === null) {
    return false;
  }
  event.preventDefault();
  const heads = [...rail.querySelectorAll<HTMLElement>('[data-rail-line-head]')];
  const index = heads.indexOf(event.currentTarget);
  heads[Math.max(0, Math.min(heads.length - 1, index + step))]?.focus();
  return true;
}

function LineMark(props: { readonly entry: ActionEntry }): ReactNode {
  const { mark, rows } = props.entry;
  if (mark === 'none') {
    return null;
  }
  if (mark === 'failed') {
    return (
      <span className={styles.mark} data-rail-mark="failed">
        <span aria-hidden="true">✕</span>
        {processState('failed')}
      </span>
    );
  }
  const status =
    mark === 'running' ? 'running' : (rows.find((row) => row.status !== undefined)?.status ?? '');
  return (
    <span className={styles.mark} data-rail-mark={mark}>
      {processState(status)}
    </span>
  );
}

function Members(props: { readonly rows: readonly GuiRow[] }): ReactNode {
  return (
    <span className={styles.members}>
      {props.rows.map((row, index) => (
        <Fragment key={row.id}>
          {index === 0 ? null : <span aria-hidden="true"> · </span>}
          <span
            data-row={row.kind}
            data-call-id={row.callId}
            data-status={row.status}
            data-frozen={String(row.frozen)}
          >
            {row.summary ?? ''}
          </span>
        </Fragment>
      ))}
    </span>
  );
}

function Evidence(props: {
  readonly entry: ActionEntry;
  readonly leaving: boolean;
  readonly onSettled: () => void;
  readonly onOpenLibrary?: (() => void) | undefined;
}): ReactNode {
  const rows = props.entry.rows.filter(hasProcessDetail);
  return (
    <div
      className={styles.evidence}
      data-rail-evidence={props.leaving ? 'leaving' : 'open'}
      onAnimationEnd={(event) => {
        if (props.leaving && event.target === event.currentTarget) {
          props.onSettled();
        }
      }}
    >
      <div className={styles.evidenceInner}>
        {rows.map((row) => (
          <div key={row.id} className={styles.evidenceItem} data-rail-evidence-of={row.id}>
            {rows.length > 1 && row.summary ? (
              <p className={styles.evidenceLabel}>{row.summary}</p>
            ) : null}
            <ProcessEvidence row={row} onOpenLibrary={props.onOpenLibrary} />
          </div>
        ))}
      </div>
    </div>
  );
}

function ActionLine(props: {
  readonly entry: ActionEntry;
  readonly state: RailOpenState;
  readonly tabStop: boolean;
  readonly onFocusLine: (key: string) => void;
  readonly onOpenLibrary?: (() => void) | undefined;
}): ReactNode {
  const { entry, state } = props;
  const expandable = entry.rows.some(hasProcessDetail);
  const open = state.openKey === entry.key;
  const leaving = !open && state.leavingKey === entry.key;
  const body = (
    <>
      <span className={styles.title}>{entry.title}</span>
      <Members rows={entry.rows} />
      <LineMark entry={entry} />
    </>
  );
  return (
    <div
      className={styles.line}
      data-rail-line={entry.key}
      data-rail-line-mark={entry.mark}
      data-rail-open={String(open)}
    >
      {expandable ? (
        <div
          role="button"
          tabIndex={props.tabStop ? 0 : -1}
          className={styles.head}
          data-rail-line-head={entry.key}
          data-process-toggle=""
          aria-expanded={open}
          onFocus={() => props.onFocusLine(entry.key)}
          onClick={() => state.toggle(entry.key)}
          onKeyDown={(event) => {
            if (moveFocus(event)) {
              return;
            }
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              state.toggle(entry.key);
            }
          }}
        >
          {body}
        </div>
      ) : (
        <div className={styles.head} data-rail-line-static="">
          {body}
        </div>
      )}
      {open || leaving ? (
        <Evidence
          entry={entry}
          leaving={leaving}
          onSettled={state.settle}
          onOpenLibrary={props.onOpenLibrary}
        />
      ) : null}
    </div>
  );
}

export function ProcessRailLines(props: {
  readonly entries: readonly RailEntry[];
  readonly state: RailOpenState;
  readonly renderOther: (rows: readonly GuiRow[]) => ReactNode;
  readonly onOpenLibrary?: (() => void) | undefined;
}): ReactNode {
  const [focused, setFocused] = useState<string | undefined>(undefined);
  const expandableKeys = props.entries.flatMap((entry) =>
    entry.kind === 'action' && entry.rows.some(hasProcessDetail) ? [entry.key] : [],
  );
  // 只有一行在 Tab 序列里：上次聚焦的那一行，缺省是第一行可展开的。
  const tabStop =
    focused !== undefined && expandableKeys.includes(focused) ? focused : expandableKeys[0];
  return (
    <div className={styles.lines} data-rail-lines="">
      {props.entries.map((entry) =>
        entry.kind === 'action' ? (
          <ActionLine
            key={entry.key}
            entry={entry}
            state={props.state}
            tabStop={entry.key === tabStop}
            onFocusLine={setFocused}
            onOpenLibrary={props.onOpenLibrary}
          />
        ) : (
          <div key={entry.key} className={styles.other} data-rail-other="">
            {props.renderOther(entry.rows)}
          </div>
        ),
      )}
    </div>
  );
}
