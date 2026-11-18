import { FileText } from '@phosphor-icons/react';
import { Button } from '@topos/ui/controls.js';
import { useMemo, useState, type ReactNode } from 'react';

import { ActiveDock } from '@/features/conversation/index.js';
import type { DockPluginInfo } from '@/features/conversation/index.js';
import {
  NO_DOCK_PLUGINS,
  type BackgroundProcessPort,
  type GuiRow,
} from '@/features/conversation/model/index.js';
import { fileKeyOf, type FileEntry } from '@/features/file-sources/index.js';
import { humanBytes } from '@/shared/lib/human-bytes.js';
import { RetainedSurfaceFrame, useRetainedSurfaces } from '@/app/routing/surface-retention.js';

import { monitorModelOf, type MonitorModuleId } from './conversation-monitor-model.js';
import styles from './conversation-monitor.module.css';
import {
  InspectorSections,
  type InspectorNativeNode,
  type InspectorSectionsInput,
} from './InspectorSections.js';

/** App 自带分区在检视排序轴上的位置（design §23.7）；插件分区与它们同一条轴。 */
const NATIVE_ORDER: Readonly<Record<MonitorModuleId, number>> = {
  tasks: 100,
  outputs: 200,
};
const NO_SECTIONS: InspectorSectionsInput = { surfaces: [] };
const NO_OWNERS: ReadonlySet<string> = new Set();

/**
 * 「任务」分区让位（design §23.22）：替活动行说话的分区所属插件，以及**它们依赖的插件**——依赖方向取
 * 平台已知的插件依赖图，与活动面板去重同一张图；与它们无依赖关系的插件的行照常显示。
 */
function withAbsorbed(
  plugins: DockPluginInfo | undefined,
  absorbing: ReadonlySet<string>,
): DockPluginInfo | undefined {
  if (absorbing.size === 0) {
    return plugins;
  }
  const base = plugins ?? { dock: NO_DOCK_PLUGINS, titleOf: () => '插件' };
  const dock = base.dock;
  return {
    ...base,
    dock: {
      ...dock,
      absorbed: (owner) =>
        absorbing.has(owner) || [...absorbing].some((one) => dock.dependsOn(one, owner)),
    },
  };
}

export function ConversationMonitor(props: {
  rows: readonly GuiRow[];
  files: readonly FileEntry[];
  sessionId: string | null;
  background?: BackgroundProcessPort | undefined;
  onOpenFile?: ((entry: FileEntry) => void) | undefined;
  /** 插件贡献的会话检视分区；与 App 自带分区按同一条 order 轴排列。 */
  sections?: InspectorSectionsInput | undefined;
  /** 插件的依赖图、停用态与插件名（活动行的去重、移除与说明）。 */
  plugins?: DockPluginInfo | undefined;
  /** 检视列此刻显示着；关右栏、离开对话页时为假，分区界面隐藏保留并暂停活动。 */
  visible?: boolean | undefined;
}) {
  const [absorbing, setAbsorbing] = useState<ReadonlySet<string>>(NO_OWNERS);
  const plugins = useMemo(() => withAbsorbed(props.plugins, absorbing), [props.plugins, absorbing]);
  const processes = props.background?.view.items ?? [];
  const model = useMemo(
    () =>
      monitorModelOf({
        rows: props.rows,
        files: props.files,
        sessionId: props.sessionId,
        plugins: plugins?.dock,
        hasBackgroundProcesses: processes.length > 0,
      }),
    [processes.length, props.files, plugins, props.rows, props.sessionId],
  );

  const nodes: Record<MonitorModuleId, ReactNode> = {
    tasks: (
      <section className={styles.section} data-monitor-module="tasks">
        <div className={styles.sectionHeading}>
          <h2>任务</h2>
          <span>{model.tasks.items.length + processes.length}</span>
        </div>
        <ActiveDock
          rows={props.rows}
          background={props.background}
          embedded
          {...(plugins === undefined ? {} : { plugins })}
        />
      </section>
    ),
    outputs: (
      <section className={styles.section} data-monitor-module="outputs">
        <div className={styles.sectionHeading}>
          <h2>产出</h2>
          <span>{model.outputs.length}</span>
        </div>
        <ul className={styles.list}>
          {model.outputs.map((item) => (
            <li key={fileKeyOf(item)}>
              <Button
                type="text"
                htmlType="button"
                className={styles.item ?? ''}
                data-monitor-artifact={item.id}
                onClick={() => props.onOpenFile?.(item)}
              >
                <FileText size={16} />
                <span className={styles.itemTitle}>{item.name}</span>
                <span className={styles.meta}>
                  {item.bytes === undefined ? null : humanBytes(item.bytes)}
                </span>
              </Button>
            </li>
          ))}
        </ul>
      </section>
    ),
  };
  const natives: InspectorNativeNode[] = model.modules.map((key) => ({
    key,
    order: NATIVE_ORDER[key],
    node: nodes[key],
  }));

  const current = props.sections ?? NO_SECTIONS;
  const sessions = useRetainedSessionSections(props.sessionId, current, props.visible !== false);
  return (
    <div className={styles.monitor} data-monitor-pane="true">
      {sessions.map((entry) => (
        <RetainedSurfaceFrame
          key={entry.key}
          visible={entry.visible}
          className={styles.sessionSections}
        >
          <InspectorSections
            /* 目录、桥、外观取此刻的（隐藏会话同样随插件停用、升级、重连走）；会话与工作区取它自己的。 */
            input={{ ...current, ...entry.value }}
            natives={entry.visible ? natives : []}
            visible={entry.visible}
            onAbsorbingOwners={entry.visible ? setAbsorbing : undefined}
          />
        </RetainedSurfaceFrame>
      ))}
    </div>
  );
}

const INSPECTOR_SESSIONS = new Set(['conversation-inspector']);

/**
 * 检视分区按会话多实例保留（design 裁决 6 换手段）：每个会话一份分区实例，切走隐藏、切回直接显示，
 * 插件仍不需要监听上下文变化。条目只记会话与工作区这两样上下文；目录、桥、外观每次取此刻的，所以
 * 隐藏会话里的分区同样随插件停用、包摘要变化立即卸下，重连后经新桥续期。不按数量、不按时间淘汰。
 * 只有检视列显示着时当前会话才成为当前条目：列隐藏（关右栏、起始页、新建对话的那一刻）时全部条目
 * 隐藏保留，也不为一个还没看过的会话打开界面（只保留访问过的）。没有会话时的那一份是临时的。
 */
function useRetainedSessionSections(
  sessionId: string | null,
  sections: InspectorSectionsInput,
  shown: boolean,
) {
  const key = JSON.stringify([sessionId, sections.workspace?.id ?? null]);
  const context = { conversation: sections.conversation, workspace: sections.workspace };
  return useRetainedSurfaces(
    shown ? key : undefined,
    [
      {
        key,
        identity: 'conversation-inspector',
        value: context,
        transient: sessionId === null,
        context: { workspaceId: sections.workspace?.id, sessionId: sessionId ?? undefined },
      },
    ],
    INSPECTOR_SESSIONS,
  );
}
