import { activeDockViewOf, type GuiRow } from '@/features/conversation/model/index.js';
import type { DockPlugins } from '@/features/conversation/model/index.js';
import type { FileEntry } from '@/features/file-sources/index.js';

/** App 自带的两块检视分区；其余分区由插件经 `conversation-inspector` 槽贡献（design §23.7）。 */
export type MonitorModuleId = 'tasks' | 'outputs';

export interface ConversationMonitorModel {
  readonly modules: readonly MonitorModuleId[];
  readonly tasks: ReturnType<typeof activeDockViewOf>;
  readonly outputs: readonly FileEntry[];
}

export function monitorModelOf(props: {
  readonly plugins?: DockPlugins | undefined;
  readonly rows: readonly GuiRow[];
  readonly files: readonly FileEntry[];
  readonly sessionId: string | null;
  readonly hasBackgroundProcesses: boolean;
}): ConversationMonitorModel {
  const tasks = activeDockViewOf(props.rows, props.plugins);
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
  return { modules, tasks, outputs };
}
