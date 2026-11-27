import { createDefaultTools, describeBuiltinTools, filterBuiltinTools } from '@topos/core/deploy';
import type { SandboxMode, Tool } from '@topos/core';
import type { ToposHost } from './host.js';
import { execConfigOf } from './host-command-config.js';
import { HOST_REQUIRED_ENFORCEMENT } from './types.js';
import {
  exclusivePreference,
  preferenceDocuments,
  preferenceError,
  readPreference,
} from './preference-documents.js';

interface ToolPreferences {
  readonly version: 1;
  readonly revision: number;
  readonly overrides: Readonly<Record<string, boolean>>;
}
const KEY = 'builtin-tools.json';
function decode(raw: unknown): ToolPreferences {
  const row = raw as ToolPreferences;
  if (
    row === null ||
    typeof row !== 'object' ||
    row.version !== 1 ||
    !Number.isSafeInteger(row.revision) ||
    row.revision < 0 ||
    row.overrides === null ||
    typeof row.overrides !== 'object' ||
    Array.isArray(row.overrides) ||
    Object.values(row.overrides).some((value) => typeof value !== 'boolean')
  ) {
    throw preferenceError();
  }
  return { version: 1, revision: row.revision, overrides: { ...row.overrides } };
}
async function settings(host: ToposHost, workspaceId?: string): Promise<ToolPreferences> {
  return (
    (await readPreference(preferenceDocuments(host, workspaceId), KEY, decode)) ?? {
      version: 1,
      revision: 0,
      overrides: {},
    }
  );
}
export async function builtinToolSelection(
  host: ToposHost,
  workspaceId: string,
): Promise<ReadonlySet<string>> {
  const [user, workspace] = await Promise.all([settings(host), settings(host, workspaceId)]);
  return new Set(
    Object.entries({ ...user.overrides, ...workspace.overrides })
      .filter(([, enabled]) => !enabled)
      .map(([key]) => key),
  );
}
export async function listBuiltinTools(
  host: ToposHost,
  workspaceId: string,
  mode: SandboxMode = 'workspace-write',
) {
  const workspace = await host.workspaceOf(workspaceId);
  const config = execConfigOf(host, workspace.scope.root, mode);
  const tools = createDefaultTools({
    ...config,
    requiredEnforcement: HOST_REQUIRED_ENFORCEMENT,
    runner: host.process.runner,
    searchRunner: host.process.searchRunner,
    sandbox: host.process.sandbox,
  });
  const [user, local] = await Promise.all([settings(host), settings(host, workspaceId)]);
  const disabled = new Set(
    Object.entries({ ...user.overrides, ...local.overrides })
      .filter(([, enabled]) => !enabled)
      .map(([key]) => key),
  );
  const effective = new Set(filterBuiltinTools(tools, disabled).map((tool) => tool.name));
  return {
    userRevision: user.revision,
    workspaceRevision: local.revision,
    appliesTo: 'next-run' as const,
    commandUnavailableReason: config.notice,
    items: describeBuiltinTools(tools).map((tool) => ({
      ...tool,
      available: true,
      requestedEnabled: local.overrides[tool.key] ?? user.overrides[tool.key] ?? true,
      effectiveEnabled: effective.has(tool.key),
      source: sourceOf(tool.key, local, user),
    })),
  };
}
function sourceOf(key: string, workspace: ToolPreferences, user: ToolPreferences): string {
  if (Object.hasOwn(workspace.overrides, key)) {
    return 'workspace';
  }
  return Object.hasOwn(user.overrides, key) ? 'user' : 'default';
}
export async function saveBuiltinTool(
  host: ToposHost,
  workspaceId: string,
  scope: 'user' | 'workspace',
  expectedRevision: number,
  key: string,
  enabled: boolean | null,
) {
  const catalog = await listBuiltinTools(host, workspaceId);
  if (!catalog.items.some((tool) => tool.key === key && tool.configurable)) {
    throw preferenceError('TOOL_NOT_CONFIGURABLE');
  }
  const target = scope === 'user' ? undefined : workspaceId;
  const docs = preferenceDocuments(host, target);
  return exclusivePreference(docs, KEY, async () => {
    const current = await settings(host, target);
    if (current.revision !== expectedRevision) {
      throw preferenceError('PREFERENCE_CONFLICT');
    }
    const overrides = { ...current.overrides };
    if (enabled === null) {
      delete overrides[key];
    } else {
      overrides[key] = enabled;
    }
    const next: ToolPreferences = { version: 1, revision: current.revision + 1, overrides };
    await docs.write(KEY, JSON.stringify(next));
    return next;
  });
}
export function builtinToolFinalizer(
  disabled: ReadonlySet<string>,
): (tools: readonly Tool[]) => readonly Tool[] {
  return (tools) => filterBuiltinTools(tools, disabled);
}
