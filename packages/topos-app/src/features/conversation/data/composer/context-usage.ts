import {
  contextUsageOf,
  type ContextUsage,
} from '@/features/conversation/model/composer/context-usage.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import { callPluginControl } from '@/platform/host/plugin-control.js';

export async function loadContextUsage(
  bridge: HostBridge,
  workspaceId: string,
  sessionId: string,
): Promise<ContextUsage> {
  return contextUsageOf(
    await callPluginControl(bridge, 'context.usage', { workspaceId, sessionId }),
  );
}

export function contextUsageLoader(
  bridge: HostBridge | undefined,
  workspaceId: string,
  sessionId: string | null,
): { readonly onLoadContextUsage?: () => Promise<ContextUsage> } {
  if (bridge === undefined || sessionId === null) {
    return {};
  }
  return { onLoadContextUsage: () => loadContextUsage(bridge, workspaceId, sessionId) };
}
