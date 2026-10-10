import { FileText } from '@phosphor-icons/react';
import { Button } from 'antd';
import { useMemo, type ReactNode } from 'react';

import { ActiveDock } from '@/features/conversation/index.js';
import type { DockPluginInfo } from '@/features/conversation/index.js';
import {
  conversationWorkTreeOf,
  type BackgroundProcessPort,
  type GuiRow,
  type TeamBoardData,
} from '@/features/conversation/model/index.js';
import type { SummonPort } from '@/features/launchpad/application/index.js';
import { fileKeyOf, type FileEntry } from '@/features/file-sources/index.js';
import { cardOfRef } from '@/features/launchpad/model/index.js';
import { humanBytes } from '@/shared/lib/human-bytes.js';
import type { WorkItemView } from '@topos/plugin-work/wire';

import { monitorModelOf, type MonitorModuleId } from './conversation-monitor-model.js';
import styles from './conversation-monitor.module.css';
import {
  InspectorSections,
  type InspectorNativeNode,
  type InspectorSectionsInput,
} from './InspectorSections.js';

/** App 自带分区在检视排序轴上的位置；迁移给插件后沿用同一 order（design §23.7）。 */
const NATIVE_ORDER: Readonly<Record<MonitorModuleId, number>> = {
  tasks: 100,
  outputs: 200,
  team: 300,
};
const NO_SECTIONS: InspectorSectionsInput = { surfaces: [] };

export function ConversationMonitor(props: {
  rows: readonly GuiRow[];
  tree: readonly WorkItemView[];
  files: readonly FileEntry[];
  sessionId: string | null;
  summon?: SummonPort | undefined;
  board: TeamBoardData;
  background?: BackgroundProcessPort | undefined;
  onOpenFile?: ((entry: FileEntry) => void) | undefined;
  /** 插件贡献的会话检视分区；与 App 自带分区按同一条 order 轴排列。 */
  sections?: InspectorSectionsInput | undefined;
  /** 插件的依赖图、停用态与插件名（活动行的去重、移除与说明）。 */
  plugins?: DockPluginInfo | undefined;
}) {
  const tree = useMemo(
    () => conversationWorkTreeOf(props.rows, props.tree),
    [props.rows, props.tree],
  );
  const currentTeam = props.summon?.summoned;
  const summonedCard =
    props.summon === undefined || currentTeam === undefined || currentTeam === null
      ? undefined
      : cardOfRef(props.summon, currentTeam);
  const team = summonedCard?.kind === 'group' ? summonedCard : undefined;
  const processes = props.background?.view.items ?? [];
  const model = useMemo(
    () =>
      monitorModelOf({
        rows: props.rows,
        tree,
        files: props.files,
        sessionId: props.sessionId,
        plugins: props.plugins?.dock,
        hasBackgroundProcesses: processes.length > 0,
        hasTeam: team !== undefined,
      }),
    [processes.length, props.files, props.plugins, props.rows, props.sessionId, team, tree],
  );

  const nodes: Record<MonitorModuleId, ReactNode> = {
    tasks: (
      <section className={styles.section} data-monitor-module="tasks">
        <div className={styles.sectionHeading}>
          <h2>任务</h2>
          <span>{model.tasks.items.length + processes.length}</span>
        </div>
        <ActiveDock
          rows={team === undefined ? props.rows : []}
          tree={team === undefined ? tree : []}
          background={props.background}
          embedded
          {...(props.plugins === undefined ? {} : { plugins: props.plugins })}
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
    team: (
      <section className={styles.section} data-monitor-module="team">
        <div className={styles.sectionHeading}>
          <h2>团队</h2>
          <span>{team?.members.length ?? 0}</span>
        </div>
        <ActiveDock
          rows={props.rows}
          tree={tree}
          summon={props.summon}
          board={props.board}
          embedded
        />
      </section>
    ),
  };
  const natives: InspectorNativeNode[] = model.modules.map((key) => ({
    key,
    order: NATIVE_ORDER[key],
    node: nodes[key],
  }));

  return (
    <div className={styles.monitor} data-monitor-pane="true">
      <InspectorSections input={props.sections ?? NO_SECTIONS} natives={natives} />
    </div>
  );
}
