import type { UiControlProxy as HostBridge } from '@topos/ui-extension';

export type ContextUsagePartKind = 'system' | 'conversation' | 'tools' | 'injected';

export interface ContextUsagePart {
  readonly kind: ContextUsagePartKind;
  readonly estimatedTokens: number;
}

export interface ContextUsage {
  readonly estimatedTokens: number;
  readonly limitTokens: number;
  readonly limitSource: 'configured' | 'assumed';
  readonly unsizedBlobs: number;
  readonly parts: readonly ContextUsagePart[];
}

function recordOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

function nonNegative(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0;
}

function partOf(value: unknown): ContextUsagePart | undefined {
  const record = recordOf(value);
  const kind = record.kind;
  if (kind !== 'system' && kind !== 'conversation' && kind !== 'tools' && kind !== 'injected') {
    return undefined;
  }
  return { kind, estimatedTokens: nonNegative(record.estimatedTokens) };
}

export function contextUsageOf(value: unknown): ContextUsage {
  const record = recordOf(value);
  const limitTokens = nonNegative(record.limitTokens);
  const source = record.limitSource;
  return {
    estimatedTokens: nonNegative(record.estimatedTokens),
    limitTokens: limitTokens > 0 ? limitTokens : 1,
    limitSource: source === 'configured' ? 'configured' : 'assumed',
    unsizedBlobs: nonNegative(record.unsizedBlobs),
    parts: Array.isArray(record.parts)
      ? record.parts.map(partOf).filter((part): part is ContextUsagePart => part !== undefined)
      : [],
  };
}

export async function loadContextUsage(
  bridge: HostBridge,
  workspaceId: string,
  sessionId: string,
): Promise<ContextUsage> {
  return contextUsageOf(
    await bridge.call('@topos/plugin-context.usage', { workspaceId, sessionId }),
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
