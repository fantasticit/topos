import { activeDockViewOf, type GuiRow } from '@/features/conversation/model/index.js';
import type { DockPlugins } from '@/features/conversation/model/index.js';
import type { FileEntry } from '@/features/file-sources/index.js';
import type { WorkItemView } from '@topos/plugin-work/wire';

export type MonitorModuleId = 'tasks' | 'outputs' | 'team';

export interface ConversationMonitorModel {
  readonly modules: readonly MonitorModuleId[];
  readonly tasks: ReturnType<typeof activeDockViewOf>;
  readonly outputs: readonly FileEntry[];
}

export function monitorModelOf(props: {
  readonly plugins?: DockPlugins | undefined;
  readonly rows: readonly GuiRow[];
  readonly tree: readonly WorkItemView[];
  readonly files: readonly FileEntry[];
  readonly sessionId: string | null;
  readonly hasBackgroundProcesses: boolean;
  readonly hasTeam: boolean;
}): ConversationMonitorModel {
  const tasks = activeDockViewOf(props.rows, props.tree, props.plugins);
  const outputs = props.files.filter(
    (item) => item.sessionId === props.sessionId && item.removed !== true,
  );
  const modules: MonitorModuleId[] = [];
  if (tasks.items.length > 0 || props.hasBackgroundProcesses) {
    modules.push('tasks');
  }
  if (outputs.length > 0) {
    modules.push('outputs');
  }
  if (props.hasTeam) {
    modules.push('team');
  }
  return { modules, tasks, outputs };
}
