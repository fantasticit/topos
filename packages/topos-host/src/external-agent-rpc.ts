import type { ExternalSessionSelection } from '@topos/plugin-external-agent';
import type { ToposHost } from './host.js';
import { externalRuntimeFor } from './external-agent-runtime.js';
import { openHostPluginUserScope } from './plugin-data-scopes.js';
import { requiredString, optionalString } from './json-rpc.js';

export const EXTERNAL_AGENT_METHODS = ['external-agent.monitor'] as const;

export function externalSelectionOf(value: unknown): ExternalSessionSelection | undefined {
  if (value === undefined || value === 'topos') {
    return undefined;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('执行引擎配置无效。');
  }
  const raw = value as Record<string, unknown>;
  return { agent: requiredString(raw, 'agent'), project: requiredString(raw, 'project') };
}

export async function handleExternalAgent(
  host: ToposHost,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  await openHostPluginUserScope(host);
  const runtime = externalRuntimeFor(host);
  await runtime.ready;
  if (method === 'external-agent.monitor') {
    return monitorSnapshot(host, runtime, params);
  }
  throw new Error('不支持的外部任务操作。');
}

async function monitorSnapshot(
  host: ToposHost,
  runtime: ReturnType<typeof externalRuntimeFor>,
  params: Record<string, unknown>,
) {
  const workspaceId = optionalString(params, 'workspaceId') ?? host.selectedWorkspaceId;
  if (!workspaceId) {
    throw new Error('请先选择工作区。');
  }
  const snapshot = await runtime.readMonitor(workspaceId, {
    ...(typeof params.after === 'number' ? { after: params.after } : {}),
    ...(typeof params.epoch === 'string' ? { epoch: params.epoch } : {}),
    ...(typeof params.cursor === 'string' ? { cursor: params.cursor } : {}),
    ...(typeof params.limit === 'number' ? { limit: params.limit } : {}),
  });
  const sessions = await host.listSessions(workspaceId);
  const titles = new Map(sessions.map((session) => [session.sessionId, session.title]));
  return {
    ...snapshot,
    items: snapshot.items.map((item) => ({
      ...item,
      ...(titles.get(item.ownerSessionId) ? { ownerTitle: titles.get(item.ownerSessionId) } : {}),
    })),
  };
}
