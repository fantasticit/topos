import { activeDockViewOf, type GuiRow } from '@/features/conversation/model/index.js';
import type { DockPlugins } from '@/features/conversation/model/index.js';
import type { LibraryRow } from '@/platform/host/contracts/artifact-listings.js';
import type { WorkItemView } from '@topos/plugin-work/wire';

export type MonitorModuleId = 'tasks' | 'artifacts' | 'team';

export interface ConversationMonitorModel {
  readonly modules: readonly MonitorModuleId[];
  readonly tasks: ReturnType<typeof activeDockViewOf>;
  readonly artifacts: readonly LibraryRow[];
}

export function monitorModelOf(props: {
  readonly plugins?: DockPlugins | undefined;
  readonly rows: readonly GuiRow[];
  readonly tree: readonly WorkItemView[];
  readonly library: readonly LibraryRow[];
  readonly sessionId: string | null;
  readonly hasBackgroundProcesses: boolean;
  readonly hasTeam: boolean;
}): ConversationMonitorModel {
  const tasks = activeDockViewOf(props.rows, props.tree, props.plugins);
  const artifacts = props.library.filter(
    (item) => item.sessionId === props.sessionId && item.status !== 'cleaned',
  );
  const modules: MonitorModuleId[] = [];
  if (tasks.items.length > 0 || props.hasBackgroundProcesses) {
    modules.push('tasks');
  }
  if (artifacts.length > 0) {
    modules.push('artifacts');
  }
  if (props.hasTeam) {
    modules.push('team');
  }
  return { modules, tasks, artifacts };
}
