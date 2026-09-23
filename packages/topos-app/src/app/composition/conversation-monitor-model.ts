import { activeDockViewOf, type GuiRow } from '@/features/conversation/model/index.js';
import type { LibraryRow } from '@/platform/host/contracts/artifact-listings.js';
import { parseMentions } from '@/shared/lib/mention.js';
import type { WorkItemView } from '@topos/core/protocol';

export type MonitorModuleId = 'tasks' | 'artifacts' | 'capabilities' | 'team';

export interface MonitorCapability {
  readonly kind: 'skill' | 'mcp';
  readonly id: string;
  readonly label: string;
}

export interface ConversationMonitorModel {
  readonly modules: readonly MonitorModuleId[];
  readonly tasks: ReturnType<typeof activeDockViewOf>;
  readonly artifacts: readonly LibraryRow[];
  readonly capabilities: readonly MonitorCapability[];
}

const MENTION_FIELDS: readonly (keyof GuiRow)[] = [
  'text',
  'preview',
  'workTitle',
  'summary',
  'argsText',
];

function skillCapabilitiesOf(rows: readonly GuiRow[]): readonly MonitorCapability[] {
  const seen = new Set<string>();
  const capabilities: MonitorCapability[] = [];
  for (const row of rows) {
    const invokedSkill =
      row.kind === 'tool' && row.name === 'Skill' ? row.summary?.trim() : undefined;
    if (invokedSkill && !seen.has(invokedSkill)) {
      seen.add(invokedSkill);
      capabilities.push({ kind: 'skill', id: invokedSkill, label: invokedSkill });
    }
    for (const field of MENTION_FIELDS) {
      const value = row[field];
      if (typeof value !== 'string') {
        continue;
      }
      for (const { mention } of parseMentions(value)) {
        if (mention.kind !== 'skill' || seen.has(mention.id)) {
          continue;
        }
        seen.add(mention.id);
        capabilities.push({ kind: 'skill', id: mention.id, label: mention.label });
      }
    }
  }
  return capabilities;
}

function mcpCapabilityOf(name: string | undefined): MonitorCapability | undefined {
  if (!name?.startsWith('mcp__')) {
    return undefined;
  }
  const separator = name.indexOf('__', 'mcp__'.length);
  if (separator === -1) {
    return undefined;
  }
  const server = name.slice('mcp__'.length, separator);
  if (server === '') {
    return undefined;
  }
  return { kind: 'mcp', id: server, label: server };
}

function mcpCapabilitiesOf(rows: readonly GuiRow[]): readonly MonitorCapability[] {
  const seen = new Set<string>();
  const capabilities: MonitorCapability[] = [];
  for (const row of rows) {
    if (row.kind !== 'tool') {
      continue;
    }
    const capability = mcpCapabilityOf(row.name);
    if (capability === undefined || seen.has(capability.id)) {
      continue;
    }
    seen.add(capability.id);
    capabilities.push(capability);
  }
  return capabilities;
}

export function monitorModelOf(props: {
  readonly rows: readonly GuiRow[];
  readonly tree: readonly WorkItemView[];
  readonly library: readonly LibraryRow[];
  readonly sessionId: string | null;
  readonly hasBackgroundProcesses: boolean;
  readonly hasTeam: boolean;
}): ConversationMonitorModel {
  const tasks = activeDockViewOf(props.rows, props.tree);
  const artifacts = props.library.filter(
    (item) => item.sessionId === props.sessionId && item.status !== 'cleaned',
  );
  const capabilities = [...skillCapabilitiesOf(props.rows), ...mcpCapabilitiesOf(props.rows)];
  const modules: MonitorModuleId[] = [];
  if (tasks.items.length > 0 || props.hasBackgroundProcesses) {
    modules.push('tasks');
  }
  if (artifacts.length > 0) {
    modules.push('artifacts');
  }
  if (capabilities.length > 0) {
    modules.push('capabilities');
  }
  if (props.hasTeam) {
    modules.push('team');
  }
  return { modules, tasks, artifacts, capabilities };
}
