import { Button } from '@topos/ui/controls.js';
import { ChevronDown, ChevronRight } from '@topos/ui/icons.js';
import {
  useCallback,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import {
  railEntriesOf,
  railSummaryOf,
  type RailEntry,
  type RailPhase,
  type RailSummary,
} from '@/features/conversation/model/transcript/process-rail.js';
import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import { useTurnCollapsed } from '@/features/conversation/ui/transcript/process-rail-state.js';
import {
  ProcessRailLines,
  type RailOpenState,
} from '@/features/conversation/ui/transcript/ProcessRailLines.js';
import { durationTextOf } from '@/shared/lib/moment-text.js';
import styles from '@/features/conversation/ui/transcript/turn-process-summary.module.css';

/**
 * 一轮的**处理记录**（U02）：头部一句摘要 + 一条动作档导轨。
 *
 * 运行中与完成后是同一个组件、同一条导轨（用户裁决 Q1=A）：缺省展开到动作档，每步一行、
 * 同类合并、证据默认不展开；完成那一刻只换头部摘要，不塌缩、不跳动。用户可以用头部开关
 * 手动收起整段，按轮记住（`process-rail-state.ts`）。
 */
export function TurnProcessSummary(props: {
  /** 这一轮的标识，收起状态按它记。 */
  turnKey: string;
  /** 这一轮的过程行（工具、思考、提示、插件卡），按到达顺序。 */
  rows: readonly GuiRow[];
  phase: RailPhase;
  durationMs?: number | undefined;
  /** 非动作行（提示、插件卡）照它们原本的样子画。 */
  renderOther: (rows: readonly GuiRow[]) => ReactNode;
  onOpenLibrary?: (() => void) | undefined;
}) {
  const [collapsed, setCollapsed] = useTurnCollapsed(props.turnKey);
  const entries = useMemo(() => railEntriesOf(props.rows), [props.rows]);
  const summary = railSummaryOf(props.rows, props.phase);
  const open = useRailOpen();
  const lines = useRef<HTMLDivElement>(null);
  const [focusKey, setFocusKey] = useState<{ key: string } | undefined>(undefined);
  const summaryId = useId();
  useLayoutEffect(() => {
    if (focusKey === undefined) {
      return;
    }
    const head = [
      ...(lines.current?.querySelectorAll<HTMLElement>('[data-rail-line-head]') ?? []),
    ].find((node) => node.dataset.railLineHead === focusKey.key);
    head?.focus();
  }, [focusKey]);
  const toggle = () => setCollapsed(!collapsed);
  const jumpToFailure = () => {
    const failed = firstFailedKey(entries);
    if (failed === undefined) {
      return;
    }
    setCollapsed(false);
    open.openOnly(failed);
    setFocusKey({ key: failed });
  };
  return (
    <section
      className={styles.summary}
      data-turn-process-group="true"
      data-rail-phase={props.phase}
    >
      <div className={styles.header}>
        <div
          role="button"
          tabIndex={0}
          className={styles.toggle}
          data-turn-process-summary="true"
          data-process-count={String(props.rows.length)}
          data-process-steps={String(summary.steps)}
          aria-expanded={!collapsed}
          aria-label={collapsed ? '展开处理记录' : '收起处理记录'}
          aria-describedby={summaryId}
          onClick={toggle}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              toggle();
            }
          }}
        >
          {collapsed ? (
            <ChevronRight size={14} aria-hidden="true" />
          ) : (
            <ChevronDown size={14} aria-hidden="true" />
          )}
          <span
            id={summaryId}
            className={styles.overview}
            data-assistant-duration={
              props.durationMs === undefined ? undefined : String(props.durationMs)
            }
          >
            {headlineOf(summary, props.durationMs)}
          </span>
        </div>
        {summary.failed === 0 ? null : (
          <>
            <span className={styles.failed} data-rail-failed={String(summary.failed)}>
              <span aria-hidden="true">✕</span>
              {`${String(summary.failed)} 步失败`}
            </span>
            <Button
              type="link"
              size="small"
              className={styles.jump ?? ''}
              data-rail-jump-failed=""
              onClick={jumpToFailure}
            >
              跳到失败步骤
            </Button>
          </>
        )}
      </div>
      {collapsed ? null : (
        <div ref={lines} className={styles.content} data-turn-process-content="true">
          {summary.steps === 0 && props.phase !== 'running' ? (
            <p className={styles.empty} data-rail-empty="">
              本轮没有调用任何工具
            </p>
          ) : null}
          <ProcessRailLines
            entries={entries}
            state={open}
            renderOther={props.renderOther}
            onOpenLibrary={props.onOpenLibrary}
          />
        </div>
      )}
    </section>
  );
}

/** 头部那一句：处理记录 · 已工作 {t} · 第 {n} 步 / 共 {n} 步 / 已停止，共 {n} 步。 */
function headlineOf(summary: RailSummary, durationMs: number | undefined): string {
  const parts = ['处理记录'];
  if (durationMs !== undefined) {
    parts.push(`已工作 ${durationTextOf(durationMs)}`);
  }
  const steps = stepsTextOf(summary);
  if (steps !== undefined) {
    parts.push(steps);
  }
  return parts.join(' · ');
}

function stepsTextOf(summary: RailSummary): string | undefined {
  const n = String(summary.steps);
  if (summary.phase === 'stopped') {
    return `已停止，共 ${n} 步`;
  }
  if (summary.steps === 0) {
    return undefined;
  }
  return summary.phase === 'running' ? `第 ${n} 步` : `共 ${n} 步`;
}

function firstFailedKey(entries: readonly RailEntry[]): string | undefined {
  return entries.find((entry) => entry.kind === 'action' && entry.mark === 'failed')?.key;
}

/** 同时只开一条：开新的一条时，上一条进入收起动画，放完再卸载。 */
function useRailOpen(): RailOpenState & { readonly openOnly: (key: string) => void } {
  const [openKey, setOpenKey] = useState<string | undefined>(undefined);
  const [leavingKey, setLeavingKey] = useState<string | undefined>(undefined);
  const openOnly = useCallback(
    (key: string) => {
      if (openKey !== undefined && openKey !== key) {
        setLeavingKey(openKey);
      }
      setOpenKey(key);
    },
    [openKey],
  );
  const toggle = useCallback(
    (key: string) => {
      if (openKey === key) {
        setLeavingKey(key);
        setOpenKey(undefined);
        return;
      }
      openOnly(key);
    },
    [openKey, openOnly],
  );
  const settle = useCallback(() => setLeavingKey(undefined), []);
  return { openKey, leavingKey, toggle, settle, openOnly };
}
