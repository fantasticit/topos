/**
 * 转录里的**一组实时卡实例**（design §23.22，S-APP-19）。
 *
 * 正常态由 owner 的 `transcript-card` 界面画（平台只给它这一组的 `[{ key, payload }]` 与一块落点）；
 * 平台只画三种自己的态：载入中（静态占位条，高度取上次、首次 96px）、未能加载（一行说明 +
 * 「重新加载」，其下按帧随附的描述符画通用卡）、所属插件已停用（一行说明 +「前往「插件」页」，
 * 同样落到通用卡）。所属插件不在目录、或没连上后台服务时只画通用卡，不摆说明。所属插件还在、但已
 * 不再声明这个界面时（升级撤下了它）整组不画。
 */
import {
  RotateCw as ArrowClockwise,
  PlugZap as PlugsConnected,
  TriangleAlert as Warning,
} from '@topos/ui/icons.js';
import { Button } from '@topos/ui/controls.js';
import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { SurfaceReport } from '@topos/plugin-contract';

import { activityAnchorOf } from '@/features/conversation/model/activity/activity-anchor.js';
import {
  clearRevealOffsets,
  setRevealOffsets,
} from '@/features/conversation/ui/activity/reveal-offset-navigation.js';
import type { GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';

import { useLiveInstancePort } from './live-instance-context.js';
import styles from './live-instance.module.css';

const FIRST_LOAD_HEIGHT = 96;

interface GroupStatus {
  readonly phase: 'loading' | 'ready' | 'failed';
  readonly height?: number | undefined;
}

/** 这一组交给界面的快照。**按内容记住**：转录每帧重新分块，行对象每帧都是新的。 */
function useInstances(rows: readonly GuiRow[]) {
  const instances = rows.flatMap((row) =>
    row.viewKey === undefined || row.viewInstance === undefined
      ? []
      : [{ key: row.viewKey, payload: row.viewInstance.payload }],
  );
  const text = JSON.stringify(instances);
  const last = useRef({ text, instances });
  if (last.current.text !== text) {
    last.current = { text, instances };
  }
  return last.current.instances;
}

function Notice(props: {
  readonly state: 'failed' | 'disabled';
  readonly title: string;
  readonly onAction: (() => void) | undefined;
}) {
  const failed = props.state === 'failed';
  return (
    <div className={styles.notice} data-live-instance={props.state} role="status">
      {failed ? (
        <Warning aria-hidden="true" size={14} />
      ) : (
        <PlugsConnected aria-hidden="true" size={14} />
      )}
      <span>
        {failed
          ? `「${props.title}」未能加载，以下为简要信息。其余内容不受影响。`
          : `「${props.title}」所属插件已停用，以下为简要信息。`}
      </span>
      {props.onAction === undefined ? null : (
        <Button
          type="link"
          size="small"
          htmlType="button"
          className={styles.link ?? ''}
          data-live-instance-action={failed ? 'reload' : 'manage'}
          onClick={props.onAction}
        >
          {failed ? (
            <>
              <ArrowClockwise aria-hidden="true" size={13} /> 重新加载
            </>
          ) : (
            '前往「插件」页'
          )}
        </Button>
      )}
    </div>
  );
}

export function LiveInstanceGroup(props: {
  readonly rows: readonly GuiRow[];
  /** 通用卡怎么画（与转录里其余插件卡同一套）。 */
  readonly fallback: (rows: readonly GuiRow[]) => ReactNode;
}) {
  const port = useLiveInstancePort();
  const head = props.rows[0];
  const owner = head?.pluginOwner ?? '';
  const surface = head?.viewInstance?.surface ?? '';
  const instances = useInstances(props.rows);
  const state = useMemo(() => port?.stateOf(owner, surface), [port, owner, surface]);
  const [generation, setGeneration] = useState(0);
  const [status, setStatus] = useState<GroupStatus>({ phase: 'loading' });
  const node = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const group = node.current;
    if (group !== null) {
      clearRevealOffsets(group);
    }
    return () => {
      if (group !== null) {
        clearRevealOffsets(group);
      }
    };
  }, [owner, surface, instances, generation, port?.identity, state?.kind]);
  useLayoutEffect(() => {
    setStatus({ phase: 'loading' });
  }, [owner, surface, generation, port?.identity]);
  const onReport = useCallback(
    (report: SurfaceReport) => {
      const group = node.current;
      if (group !== null) {
        const keys = new Set(instances.map((one) => one.key));
        const offsets = report.revealOffsets;
        const height = report.height;
        const valid =
          height !== undefined &&
          offsets !== undefined &&
          offsets.every((one) => keys.has(one.key) && one.top + one.height <= height + 1);
        if (valid && offsets !== undefined) {
          setRevealOffsets(
            group,
            offsets.map((one) => ({ ...one, key: activityAnchorOf(owner, one.key) })),
          );
        } else {
          clearRevealOffsets(group);
        }
      }
      setStatus((previous) => ({ phase: 'ready', height: report.height ?? previous.height }));
    },
    [instances, owner],
  );
  const onFailure = useCallback(() => {
    if (node.current !== null) {
      clearRevealOffsets(node.current);
    }
    setStatus((previous) => ({ phase: 'failed', height: previous.height }));
  }, []);
  /*
   * 这一组装着哪些卡的锚点（平台按 (owner, key) 生成）：活动面板与 `conversation.reveal` 点到其中
   * 一张时滚到这一组（iframe 里那一张卡的位置平台看不见）。
   */
  const targets = JSON.stringify(instances.map((one) => activityAnchorOf(owner, one.key)));
  if (state?.kind === 'retired') {
    return null;
  }
  if (port === undefined || state === undefined || state.kind === 'missing') {
    return <>{props.fallback(props.rows)}</>;
  }
  if (state.kind === 'disabled' || status.phase === 'failed') {
    const failed = state.kind === 'available';
    return (
      <div
        ref={node}
        className={styles.group}
        data-live-instance={failed ? 'failed' : 'disabled'}
        data-live-owner={owner}
        data-live-surface={surface}
        data-dock-card-targets={targets}
      >
        <Notice
          state={failed ? 'failed' : 'disabled'}
          title={state.title}
          onAction={
            failed
              ? () => {
                  setStatus((previous) => ({ phase: 'loading', height: previous.height }));
                  setGeneration((value) => value + 1);
                }
              : port.onManagePlugins
          }
        />
        {props.fallback(props.rows)}
      </div>
    );
  }
  const ready = status.phase === 'ready';
  return (
    <div
      ref={node}
      className={styles.group}
      data-live-instance={status.phase}
      data-live-owner={owner}
      data-live-surface={surface}
      data-dock-card-targets={targets}
    >
      <div
        className={styles.body}
        style={{ height: `${String(status.height ?? FIRST_LOAD_HEIGHT)}px` }}
      >
        {ready ? null : (
          <div className={styles.skeleton} role="status">
            <i />
            <i />
            <i />
            <span className={styles.srOnly}>正在载入「{state.title}」</span>
          </div>
        )}
        <div className={styles.frame} data-ready={String(ready)}>
          {port.render({ owner, surface, generation, instances, onReport, onFailure })}
        </div>
      </div>
    </div>
  );
}
