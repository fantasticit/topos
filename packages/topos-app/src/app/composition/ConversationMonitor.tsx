import { FileText, Hammer, PlugsConnected } from '@phosphor-icons/react';
import { Button } from 'antd';
import { useMemo } from 'react';

import { ActiveDock } from '@/features/conversation/index.js';
import {
  conversationWorkTreeOf,
  type BackgroundProcessPort,
  type GuiRow,
  type TeamBoardData,
} from '@/features/conversation/model/index.js';
import type { SummonPort } from '@/features/skill-catalog/application/index.js';
import type { LibraryRow } from '@/platform/host/contracts/artifact-listings.js';
import { humanBytes } from '@/shared/lib/human-bytes.js';
import type { WorkItemView } from '@topos/core/protocol';

import { monitorModelOf } from './conversation-monitor-model.js';
import styles from './conversation-monitor.module.css';

export function ConversationMonitor(props: {
  rows: readonly GuiRow[];
  tree: readonly WorkItemView[];
  library: readonly LibraryRow[];
  sessionId: string | null;
  summon?: SummonPort | undefined;
  board: TeamBoardData;
  background?: BackgroundProcessPort | undefined;
  onOpenArtifact?: ((id: string) => void) | undefined;
}) {
  const tree = useMemo(
    () => conversationWorkTreeOf(props.rows, props.tree),
    [props.rows, props.tree],
  );
  const currentTeam = props.summon?.summoned;
  const team =
    currentTeam?.kind === 'team'
      ? props.summon?.teams.find((card) => card.id === currentTeam.id)
      : undefined;
  const processes = props.background?.view.items ?? [];
  const model = useMemo(
    () =>
      monitorModelOf({
        rows: props.rows,
        tree,
        library: props.library,
        sessionId: props.sessionId,
        hasBackgroundProcesses: processes.length > 0,
        hasTeam: team !== undefined,
      }),
    [processes.length, props.library, props.rows, props.sessionId, team, tree],
  );

  return (
    <div className={styles.monitor} data-monitor-pane="true">
      {model.modules.length === 0 ? (
        <p className={styles.globalEmpty} data-monitor-empty="true">
          当前会话尚无可监控内容。
        </p>
      ) : null}
      {model.modules.includes('tasks') ? (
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
          />
        </section>
      ) : null}
      {model.modules.includes('artifacts') ? (
        <section className={styles.section} data-monitor-module="artifacts">
          <div className={styles.sectionHeading}>
            <h2>产出</h2>
            <span>{model.artifacts.length}</span>
          </div>
          <ul className={styles.list}>
            {model.artifacts.map((item) => (
              <li key={item.id}>
                <Button
                  type="text"
                  htmlType="button"
                  className={styles.item ?? ''}
                  data-monitor-artifact={item.id}
                  onClick={() => props.onOpenArtifact?.(item.id)}
                >
                  <FileText size={16} />
                  <span className={styles.itemTitle}>{item.name}</span>
                  <span className={styles.meta}>{humanBytes(item.bytes)}</span>
                </Button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {model.modules.includes('capabilities') ? (
        <section className={styles.section} data-monitor-module="capabilities">
          <div className={styles.sectionHeading}>
            <h2>技能与 MCP</h2>
            <span>{model.capabilities.length}</span>
          </div>
          <ul className={styles.list}>
            {model.capabilities.map((capability) => (
              <li
                key={`${capability.kind}:${capability.id}`}
                className={styles.capability}
                data-monitor-capability={`${capability.kind}:${capability.id}`}
              >
                {capability.kind === 'skill' ? <Hammer size={16} /> : <PlugsConnected size={16} />}
                <span className={styles.itemTitle}>{capability.label}</span>
                <span className={styles.meta}>{capability.kind === 'skill' ? '技能' : 'MCP'}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {model.modules.includes('team') ? (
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
      ) : null}
    </div>
  );
}
