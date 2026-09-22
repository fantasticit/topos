import { useMemo } from 'react';
import {
  activeDockViewOf,
  conversationWorkTreeOf,
  type BackgroundProcessPort,
  type TeamBoardData,
  type GuiRow,
} from '@/features/conversation/model/index.js';
import { ActiveDock } from '@/features/conversation/index.js';
import type { SummonPort } from '@/features/skill-catalog/application/index.js';
import { mentionPlainText } from '@/shared/lib/mention.js';
import { processState } from '@/shared/lib/process-names.js';
import type { WorkItemView } from '@topos/core/protocol';
import styles from './conversation-monitor.module.css';

export function ConversationMonitor(props: {
  rows: readonly GuiRow[];
  tree: readonly WorkItemView[];
  summon?: SummonPort | undefined;
  board: TeamBoardData;
  background?: BackgroundProcessPort | undefined;
}) {
  const tree = useMemo(
    () => conversationWorkTreeOf(props.rows, props.tree),
    [props.rows, props.tree],
  );
  const view = useMemo(() => activeDockViewOf(props.rows, tree), [props.rows, tree]);
  const currentTeam = props.summon?.summoned;
  const team =
    currentTeam?.kind === 'team'
      ? props.summon?.teams.find((card) => card.id === currentTeam.id)
      : undefined;
  const todo = tree.filter(
    (item) =>
      (item.status === 'pending' || item.status === 'blocked' || item.status === 'failed') &&
      (team === undefined || (item.assignee !== 'topos.team.member' && item.assignee !== 'member')),
  );
  const processes = props.background?.view.items ?? [];
  const activeCount =
    team === undefined
      ? view.items.filter((item) => item.status === 'in_progress' || item.kind === 'workflow')
          .length
      : 0;

  return (
    <div className={styles.monitor} data-monitor-pane="true">
      <section className={styles.section} aria-labelledby="monitor-activity-title">
        <h2 id="monitor-activity-title">活动</h2>
        {activeCount === 0 && processes.length === 0 ? (
          <p className={styles.empty}>当前没有进行中的活动。</p>
        ) : null}
        <ActiveDock
          rows={team === undefined ? props.rows : []}
          tree={team === undefined ? tree : []}
          background={props.background}
          activeOnly
          embedded
        />
      </section>
      <section className={styles.section} aria-labelledby="monitor-todo-title">
        <h2 id="monitor-todo-title">待办</h2>
        {todo.length === 0 ? (
          <p className={styles.empty}>当前没有待办事项。</p>
        ) : (
          <ul className={styles.list}>
            {todo.map((item) => (
              <li key={item.id} className={styles.item} data-monitor-todo-item={item.id}>
                <span className={styles.itemTitle}>{mentionPlainText(item.title)}</span>
                <span className={styles.meta}>{processState(item.status)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className={styles.section} aria-labelledby="monitor-team-title">
        <h2 id="monitor-team-title">团队</h2>
        {team === undefined ? (
          <p className={styles.empty}>当前会话没有团队。</p>
        ) : (
          <ActiveDock
            rows={props.rows}
            tree={tree}
            summon={props.summon}
            board={props.board}
            embedded
          />
        )}
      </section>
    </div>
  );
}
