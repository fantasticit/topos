import { LinkBreak, Warning } from '@phosphor-icons/react';
import { Button } from 'antd';
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { SurfaceReport } from '@topos/plugin-contract';

import { PluginSurfaceHost } from '@/app/routing/PluginSurfaceHost.js';
import type { PluginInspectorSurface } from '@/features/capabilities/data/index.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

/** 分区只用到宿主桥的这三格；结构化取用，便于替身与组合根各自提供。 */
type SectionBridge = Pick<HostBridge, 'call' | 'openPluginTopic' | 'previewOrigin'>;

import monitorStyles from './conversation-monitor.module.css';
import styles from './inspector-sections.module.css';
import {
  disabledFootnoteOf,
  inspectorLayoutOf,
  inspectorSectionKey,
  inspectorSectionLive,
  LOADING_STATUS,
  type InspectorNativeModule,
  type InspectorSectionStatus,
} from './inspector-sections-model.js';

/** 首次载入、尚无上次高度时的主体占位高度（S-APP-06b）。 */
const FIRST_LOAD_HEIGHT = 96;

export interface InspectorSectionsInput {
  /** 目录里全部 conversation-inspector 分区，含停用插件的（供停用脚注取标题）。 */
  readonly surfaces: readonly PluginInspectorSurface[];
  readonly bridge?: SectionBridge | undefined;
  readonly conversation?: Readonly<{ sessionId: string; title: string; pulse: number }> | undefined;
  /** 打开「插件」页的「插件」页签。 */
  readonly onManagePlugins?: (() => void) | undefined;
}

export interface InspectorNativeNode extends InspectorNativeModule {
  readonly node: ReactNode;
}

type StatusUpdate = (previous: InspectorSectionStatus) => InspectorSectionStatus;

/** 断连期间沿用上一次的桥：分区冻结而不是卸载，重连拿到新桥后自然换新会话与端口。 */
function useLastBridge(bridge: SectionBridge | undefined): SectionBridge | undefined {
  const last = useRef(bridge);
  if (bridge !== undefined) {
    last.current = bridge;
  }
  return last.current;
}

/** 本次打开期间见过处于可用状态的分区；检视列卸载即清空（停用脚注不常驻）。 */
function useSeenSections(surfaces: readonly PluginInspectorSurface[]): ReadonlyMap<string, string> {
  const [seen, setSeen] = useState<ReadonlyMap<string, string>>(new Map());
  useEffect(() => {
    const fresh = surfaces.filter(
      (surface) => inspectorSectionLive(surface) && !seen.has(inspectorSectionKey(surface)),
    );
    if (fresh.length > 0) {
      setSeen((previous) => {
        const next = new Map(previous);
        for (const surface of fresh) {
          next.set(inspectorSectionKey(surface), surface.title);
        }
        return next;
      });
    }
  }, [seen, surfaces]);
  return seen;
}

function useSectionStatuses(bridge: SectionBridge | undefined) {
  const [statuses, setStatuses] = useState<ReadonlyMap<string, InspectorSectionStatus>>(new Map());
  const update = useCallback((key: string, next: StatusUpdate) => {
    setStatuses((previous) => {
      const updated = new Map(previous);
      updated.set(key, next(previous.get(key) ?? LOADING_STATUS));
      return updated;
    });
  }, []);
  // 新连接即新会话：去掉计数与答复，保留高度作占位。
  useEffect(() => {
    setStatuses((previous) => {
      const reset = new Map<string, InspectorSectionStatus>();
      for (const [key, status] of previous) {
        reset.set(key, { phase: 'loading', height: status.height });
      }
      return reset;
    });
  }, [bridge]);
  return { statuses, update };
}

export function InspectorSections(props: {
  readonly input: InspectorSectionsInput;
  readonly natives: readonly InspectorNativeNode[];
}) {
  const { input } = props;
  const bridge = useLastBridge(input.bridge);
  const frozen = input.bridge === undefined;
  const { statuses, update } = useSectionStatuses(bridge);
  const seen = useSeenSections(input.surfaces);
  const layout = inspectorLayoutOf({
    surfaces: input.surfaces,
    statuses,
    natives: props.natives,
    seen,
  });
  const nodes = new Map(props.natives.map((native) => [native.key, native.node]));
  const footnote = disabledFootnoteOf(layout.disabledTitles);
  const hasSections = layout.entries.some((entry) => entry.kind === 'section');

  return (
    <>
      {frozen && hasSections ? (
        <p className={styles.degraded} data-inspector-disconnected="true" role="status">
          <LinkBreak aria-hidden="true" size={16} />
          后台服务连接中断。重新连接后将恢复此界面。
        </p>
      ) : null}
      {layout.empty ? (
        <p className={monitorStyles.globalEmpty} data-monitor-empty="true">
          当前会话尚无可监控内容。
        </p>
      ) : null}
      {layout.pending ? (
        <div className={styles.skeleton} data-inspector-pending="true" role="status">
          <i />
          <i />
          <span className={styles.srOnly}>正在载入监控内容</span>
        </div>
      ) : null}
      {layout.entries.map((entry) =>
        entry.kind === 'native' ? (
          <NativeSlot key={entry.key} node={nodes.get(entry.key)} />
        ) : (
          <InspectorSection
            key={entry.key}
            surface={entry.surface}
            status={statuses.get(entry.key) ?? LOADING_STATUS}
            visible={entry.visible}
            frozen={frozen}
            bridge={bridge}
            conversation={input.conversation}
            onManagePlugins={input.onManagePlugins}
            onStatus={(next) => update(entry.key, next)}
          />
        ),
      )}
      {footnote === null ? null : (
        <div className={styles.footnote} data-inspector-footnote="true">
          <span>{footnote}</span>
          <Button
            type="link"
            htmlType="button"
            className={styles.link ?? ''}
            onClick={input.onManagePlugins}
          >
            管理插件
          </Button>
        </div>
      )}
    </>
  );
}

function NativeSlot(props: { readonly node: ReactNode }) {
  return <>{props.node}</>;
}

function InspectorSection(props: {
  readonly surface: PluginInspectorSurface;
  readonly status: InspectorSectionStatus;
  readonly visible: boolean;
  readonly frozen: boolean;
  readonly bridge: SectionBridge | undefined;
  readonly conversation: InspectorSectionsInput['conversation'];
  readonly onManagePlugins: (() => void) | undefined;
  readonly onStatus: (next: StatusUpdate) => void;
}) {
  const headingId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const [generation, setGeneration] = useState(0);
  const focusAfterReload = useRef(false);
  const { onStatus, status, surface } = props;
  const onReport = useCallback(
    (summary: SurfaceReport) =>
      onStatus((previous) => ({
        phase: 'ready',
        active: summary.active ?? previous.active,
        count: summary.count ?? previous.count,
        height: summary.height ?? previous.height,
      })),
    [onStatus],
  );
  const onFailure = useCallback(
    () => onStatus((previous) => ({ phase: 'failed', height: previous.height })),
    [onStatus],
  );
  const reload = () => {
    focusAfterReload.current = true;
    onStatus((previous) => ({ phase: 'loading', height: previous.height }));
    setGeneration((value) => value + 1);
  };
  useEffect(() => {
    if (focusAfterReload.current) {
      focusAfterReload.current = false;
      heading.current?.focus();
    }
  }, [generation]);

  return (
    <section
      className={props.visible ? monitorStyles.section : styles.hidden}
      data-inspector-section={surface.id}
      data-section-state={status.phase}
      data-visible={String(props.visible)}
      data-frozen={String(props.frozen)}
      aria-labelledby={headingId}
      aria-hidden={props.visible ? undefined : true}
      inert={!props.visible || props.frozen}
    >
      <div className={monitorStyles.sectionHeading}>
        <h2 ref={heading} id={headingId} className={styles.title} tabIndex={-1}>
          {surface.title}
        </h2>
        {status.count === undefined ? null : (
          <span data-inspector-count="true">{status.count}</span>
        )}
      </div>
      {status.phase === 'failed' ? (
        <SectionFailure title={surface.title} onReload={reload} onManage={props.onManagePlugins} />
      ) : (
        <div
          className={styles.body}
          data-inspector-body="true"
          style={{ height: `${String(status.height ?? FIRST_LOAD_HEIGHT)}px` }}
        >
          {status.phase === 'loading' ? (
            <div className={styles.skeleton} role="status">
              <i />
              <i />
              <i />
              <span className={styles.srOnly}>正在载入「{surface.title}」分区</span>
            </div>
          ) : null}
          <div className={styles.frame} data-ready={String(status.phase === 'ready')}>
            <PluginSurfaceHost
              key={generation}
              active
              bridge={props.bridge}
              {...(props.conversation === undefined ? {} : { conversation: props.conversation })}
              onFailure={onFailure}
              onReport={onReport}
              surface={surface}
            />
          </div>
        </div>
      )}
    </section>
  );
}

function SectionFailure(props: {
  readonly title: string;
  readonly onReload: () => void;
  readonly onManage: (() => void) | undefined;
}) {
  return (
    <div className={styles.failure} role="alert">
      <p className={styles.failureTitle}>
        <Warning aria-hidden="true" size={16} />「{props.title}」分区未能加载
      </p>
      <p>
        该分区的插件界面在打开时出错，其余分区不受影响。请重新加载此分区；如仍无法显示，请打开「插件」页的「插件」页签查看「
        {props.title}」的状态。
      </p>
      <div className={styles.actions}>
        <Button
          type="primary"
          size="small"
          htmlType="button"
          data-inspector-action="reload"
          onClick={props.onReload}
        >
          重新加载
        </Button>
        <Button
          size="small"
          htmlType="button"
          data-inspector-action="manage"
          onClick={props.onManage}
        >
          前往「插件」页
        </Button>
      </div>
    </div>
  );
}
