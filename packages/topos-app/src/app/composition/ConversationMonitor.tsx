import { FileText, Hammer, PlugsConnected } from '@phosphor-icons/react';
import { Button } from 'antd';
import { useMemo, useState } from 'react';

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

import {
  monitorModelOf,
  type ConversationMonitorModel,
  type MonitorModuleId,
} from './conversation-monitor-model.js';
import styles from './conversation-monitor.module.css';

const MODULE_LABELS: Readonly<Record<MonitorModuleId, string>> = {
  tasks: '任务',
  artifacts: '产出',
  capabilities: '技能与 MCP',
  team: '团队',
};

function preferredModuleOf(modules: readonly MonitorModuleId[]): MonitorModuleId | undefined {
  if (modules.includes('team')) {
    return 'team';
  }
  if (modules.includes('tasks')) {
    return 'tasks';
  }
  return modules[0];
}

function moduleCountOf(
  id: MonitorModuleId,
  model: ConversationMonitorModel,
  processCount: number,
  teamMemberCount: number,
): number {
  if (id === 'tasks') {
    return model.tasks.items.length + processCount;
  }
  if (id === 'artifacts') {
    return model.artifacts.length;
  }
  if (id === 'capabilities') {
    return model.capabilities.length;
  }
  return teamMemberCount;
}

interface ModuleSelection {
  readonly sessionId: string | null;
  readonly module: MonitorModuleId | undefined;
}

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
  const preferredModule = preferredModuleOf(model.modules);
  const [selection, setSelection] = useState<ModuleSelection>({
    sessionId: null,
    module: undefined,
  });
  const selectedModule =
    selection.sessionId === props.sessionId &&
    selection.module !== undefined &&
    model.modules.includes(selection.module)
      ? selection.module
      : preferredModule;
  const showModuleTabs = model.modules.length > 1;

  return (
    <div className={styles.monitor} data-monitor-pane="true">
      {model.modules.length === 0 ? (
        <p className={styles.globalEmpty} data-monitor-empty="true">
          当前会话尚无可监控内容。
        </p>
      ) : null}
      {showModuleTabs ? (
        <div className={styles.moduleTabs} role="tablist" aria-label="任务监控模块">
          {model.modules.map((module) => (
            <Button
              key={module}
              type="text"
              role="tab"
              className={styles.moduleTab ?? ''}
              data-monitor-tab={module}
              aria-selected={selectedModule === module}
              onClick={() => setSelection({ sessionId: props.sessionId, module })}
            >
              <span>{MODULE_LABELS[module]}</span>
              <span className={styles.moduleCount}>
                {moduleCountOf(module, model, processes.length, team?.members.length ?? 0)}
              </span>
            </Button>
          ))}
        </div>
      ) : null}
      <div className={styles.moduleBody}>
        {selectedModule === 'tasks' ? (
          <section className={styles.section} data-monitor-module="tasks">
            {showModuleTabs ? null : (
              <div className={styles.sectionHeading}>
                <h2>任务</h2>
                <span>{model.tasks.items.length + processes.length}</span>
              </div>
            )}
            <ActiveDock
              rows={team === undefined ? props.rows : []}
              tree={team === undefined ? tree : []}
              background={props.background}
              embedded
            />
          </section>
        ) : null}
        {selectedModule === 'artifacts' ? (
          <section className={styles.section} data-monitor-module="artifacts">
            {showModuleTabs ? null : (
              <div className={styles.sectionHeading}>
                <h2>产出</h2>
                <span>{model.artifacts.length}</span>
              </div>
            )}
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
        {selectedModule === 'capabilities' ? (
          <section className={styles.section} data-monitor-module="capabilities">
            {showModuleTabs ? null : (
              <div className={styles.sectionHeading}>
                <h2>技能与 MCP</h2>
                <span>{model.capabilities.length}</span>
              </div>
            )}
            <ul className={styles.list}>
              {model.capabilities.map((capability) => (
                <li
                  key={`${capability.kind}:${capability.id}`}
                  className={styles.capability}
                  data-monitor-capability={`${capability.kind}:${capability.id}`}
                >
                  {capability.kind === 'skill' ? (
                    <Hammer size={16} />
                  ) : (
                    <PlugsConnected size={16} />
                  )}
                  <span className={styles.itemTitle}>{capability.label}</span>
                  <span className={styles.meta}>
                    {capability.kind === 'skill' ? '技能' : 'MCP'}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {selectedModule === 'team' ? (
          <section className={styles.section} data-monitor-module="team">
            {showModuleTabs ? null : <h2>团队</h2>}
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
    </div>
  );
}
