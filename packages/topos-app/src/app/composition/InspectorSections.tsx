import { TriangleAlert as Warning } from '@topos/ui/icons.js';
import { Button } from '@topos/ui/controls.js';
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { SurfaceReport } from '@topos/plugin-contract';

import { PluginSurfaceHost, type AppearancePlatformPort } from '@/app/routing/PluginSurfaceHost.js';
import { FrozenNotice } from '@/app/routing/plugin-surface-loading.js';
import { useDelayedSurfaceFeedback } from '@/app/routing/use-delayed-surface-feedback.js';
import {
  SURFACE_LOAD_TIMEOUT_MS,
  useSurfaceLoadTimeout,
  type SurfaceFailureReason,
} from '@/app/routing/plugin-surface-load.js';
import { digestOf } from '@/app/routing/surface-identity.js';
import type {
  PluginCatalogRow,
  PluginInspectorSurface,
} from '@/features/capabilities/data/index.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

/** 分区只用到宿主桥的这三格；结构化取用，便于替身与组合根各自提供。 */
type SectionBridge = Pick<HostBridge, 'call' | 'openPluginTopic' | 'previewOrigin'>;

import monitorStyles from './conversation-monitor.module.css';
import styles from './inspector-sections.module.css';
import {
  absorbingOwnersOf,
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
  /** 包摘要取这一份：插件升级后分区卸下并按新摘要重开（隐藏会话里的同样）。 */
  readonly catalog?: readonly Pick<PluginCatalogRow, 'id' | 'digest'>[] | undefined;
  readonly bridge?: SectionBridge | undefined;
  readonly conversation?: SectionConversation | undefined;
  readonly workspace?: Readonly<{ id: string; name: string }> | undefined;
  /** 打开「插件」页。 */
  readonly navigation?: Parameters<typeof PluginSurfaceHost>[0]['navigation'];
  readonly openConversation?: ((workspaceId: string, sessionId: string) => void) | undefined;
  readonly onManagePlugins?: (() => void) | undefined;
  /** 分区界面的外观端口（亮暗与字号以平台为准）。 */
  readonly appearance?: AppearancePlatformPort | undefined;
  /** 召唤目录（`catalog.read` 的 `summons`，头像与名册取这一份）。 */
  readonly summons?: readonly unknown[] | undefined;
  /** 把转录滚到某个插件自己的键控卡（`conversation.reveal`）。 */
  readonly onReveal?: ((owner: string, key: string) => boolean) | undefined;
}

type SectionConversation = NonNullable<Parameters<typeof PluginSurfaceHost>[0]['conversation']>;

export interface InspectorNativeNode extends InspectorNativeModule {
  readonly node: ReactNode;
}

type StatusUpdate = (previous: InspectorSectionStatus) => InspectorSectionStatus;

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

function useSectionStatuses() {
  const [statuses, setStatuses] = useState<ReadonlyMap<string, InspectorSectionStatus>>(new Map());
  const update = useCallback((key: string, next: StatusUpdate) => {
    setStatuses((previous) => {
      const updated = new Map(previous);
      updated.set(key, next(previous.get(key) ?? LOADING_STATUS));
      return updated;
    });
  }, []);
  // 状态不随换桥清空：承载器经新桥续期同一会话，界面不重载，上次的计数与高度仍然成立。
  return { statuses, update };
}

export function InspectorSections(props: {
  readonly input: InspectorSectionsInput;
  readonly natives: readonly InspectorNativeNode[];
  /** 此刻替活动行说话的分区所属插件（design §23.22）；App 自带的「任务」分区据此让位。 */
  readonly onAbsorbingOwners?: ((owners: ReadonlySet<string>) => void) | undefined;
  /** 这一份分区此刻显示着（当前会话且检视列打开）；隐藏时界面保留但暂停活动、不计加载时限。 */
  readonly visible?: boolean | undefined;
}) {
  const { input } = props;
  /*
   * 断连时承载器拿到的就是「无桥」，与其他槽位走同一条冻结路径：会话保留、不经已断开的桥续期或重开，
   * 重连后经新桥续期（成功换绑，被拒或已过期作废重开）。不沿用旧桥：经已断开的桥续期会在越过
   * 有效期时作废并重开失败，分区停在失败态。
   */
  const bridge = input.bridge;
  const frozen = bridge === undefined;
  const { statuses, update } = useSectionStatuses();
  const seen = useSeenSections(input.surfaces);
  const layout = inspectorLayoutOf({
    surfaces: input.surfaces,
    statuses,
    natives: props.natives,
    seen,
  });
  const nodes = new Map(props.natives.map((native) => [native.key, native.node]));
  const footnote = disabledFootnoteOf(layout.disabledTitles);
  const absorbing = absorbingOwnersOf({ surfaces: input.surfaces, statuses });
  const absorbingKey = [...absorbing].sort().join('\u0000');
  const onAbsorbing = props.onAbsorbingOwners;
  useEffect(() => {
    onAbsorbing?.(new Set(absorbingKey === '' ? [] : absorbingKey.split('\u0000')));
  }, [absorbingKey, onAbsorbing]);
  const hasSections = layout.entries.some((entry) => entry.kind === 'section');

  return (
    <>
      {/* 整组只一条，措辞与页面型界面的断连说明同源（UX 断连保留）。 */}
      {frozen && hasSections ? (
        <FrozenNotice
          className={styles.degraded}
          marker={{ 'data-inspector-disconnected': 'true' }}
        />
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
            shown={props.visible !== false}
            frozen={frozen}
            digest={digestOf(input.catalog ?? [], entry.surface.pluginId)}
            bridge={bridge}
            conversation={input.conversation}
            workspace={input.workspace}
            appearance={input.appearance}
            summons={input.summons}
            onReveal={input.onReveal}
            navigation={input.navigation}
            openConversation={input.openConversation}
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
  /** 整份分区（会话、检视列）此刻显示着。 */
  readonly shown: boolean;
  readonly frozen: boolean;
  readonly digest: string;
  readonly bridge: SectionBridge | undefined;
  readonly conversation: InspectorSectionsInput['conversation'];
  readonly workspace: InspectorSectionsInput['workspace'];
  readonly appearance: InspectorSectionsInput['appearance'];
  readonly summons: InspectorSectionsInput['summons'];
  readonly onReveal: InspectorSectionsInput['onReveal'];
  readonly navigation: InspectorSectionsInput['navigation'];
  readonly openConversation: InspectorSectionsInput['openConversation'];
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
        absorbsActivity: summary.absorbsActivity ?? previous.absorbsActivity,
      })),
    [onStatus],
  );
  const onFailure = useCallback(
    (failure: SurfaceFailureReason) =>
      onStatus((previous) =>
        previous.phase === 'failed'
          ? previous
          : { phase: 'failed', failure, height: previous.height },
      ),
    [onStatus],
  );
  // 分区以「首次上报」为就绪：握手了却一直不上报的，同样在统一加载时限后转失败态。断连冻结期间不计时。
  useSurfaceLoadTimeout(
    status.phase === 'loading' && !props.frozen && props.shown,
    generation,
    () => onFailure('timeout'),
  );
  /*
   * 包摘要变了（插件升级）：显示着的按新摘要重开；隐藏着的先卸下并吊销，下次显示再按新摘要开，
   * 不为看不见的分区签发。
   */
  const [mountedDigest, setMountedDigest] = useState(props.digest);
  if (props.shown && mountedDigest !== props.digest) {
    setMountedDigest(props.digest);
  }
  const outdated = mountedDigest !== props.digest;
  // 自带占位同样延迟 300 ms（加载状态）：很快就绪的分区不闪一下骨架。
  const placeholder = useDelayedSurfaceFeedback(status.phase !== 'loading', true);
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
        <SectionFailure
          title={surface.title}
          failure={status.failure ?? 'open'}
          onReload={reload}
          onManage={props.onManagePlugins}
        />
      ) : (
        <div
          className={styles.body}
          data-inspector-body="true"
          style={{ height: `${String(status.height ?? FIRST_LOAD_HEIGHT)}px` }}
        >
          {placeholder ? (
            <div className={styles.skeleton} role="status">
              <i />
              <i />
              <i />
              <span className={styles.srOnly}>正在载入「{surface.title}」分区</span>
            </div>
          ) : null}
          <div className={styles.frame} data-ready={String(status.phase === 'ready')}>
            <PluginSurfaceHost
              key={`${String(generation)}:${mountedDigest}`}
              active={!outdated}
              /* 按需分区自报有内容前也要能上报，所以只看整份分区是否显示，不看本分区是否占版面。 */
              visible={props.shown}
              bridge={props.bridge}
              {...(props.conversation === undefined ? {} : { conversation: props.conversation })}
              {...(props.workspace === undefined ? {} : { workspace: props.workspace })}
              {...(props.appearance === undefined ? {} : { appearance: props.appearance })}
              {...(props.summons === undefined ? {} : { summons: props.summons })}
              {...(props.onReveal === undefined
                ? {}
                : { onReveal: (key: string) => props.onReveal?.(surface.pluginId, key) === true })}
              onFailure={onFailure}
              onReport={onReport}
              navigation={props.navigation}
              onOpenConversationById={props.openConversation}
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
  readonly failure: SurfaceFailureReason;
  readonly onReload: () => void;
  readonly onManage: (() => void) | undefined;
}) {
  const cause = sectionFailureCause(props.failure);
  return (
    <div className={styles.failure} role="alert" data-inspector-failure={props.failure}>
      <p className={styles.failureTitle}>
        <Warning aria-hidden="true" size={16} />「{props.title}」分区未能加载
      </p>
      <p>
        该分区的插件界面{cause}
        ，其余分区不受影响。请重新加载此分区；如仍无法显示，请打开「插件」页查看「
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

function sectionFailureCause(failure: SurfaceFailureReason): string {
  if (failure === 'timeout') {
    return `未在 ${String(SURFACE_LOAD_TIMEOUT_MS / 1_000)} 秒内完成加载`;
  }
  if (failure === 'address') {
    return '加载地址不可用';
  }
  return failure === 'resource' ? '在加载或启动时出错' : '未取得打开界面所需的会话信息';
}
