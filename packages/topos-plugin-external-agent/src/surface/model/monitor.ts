export interface ContextMeasurement {
  readonly value: number;
  readonly source: 'provider' | 'configuration' | 'estimate';
  readonly precision: 'reported' | 'estimated';
  readonly at: number;
  readonly instructionId: string;
  readonly generation: number;
}
export interface ExternalObservation {
  readonly version: number;
  readonly generation: number;
  readonly instructionId: string;
  readonly phase: string;
  readonly health: 'connected' | 'unknown' | 'disconnected';
  readonly lastActivityAt: number;
  readonly reportedModel?: string;
  readonly latestInput?: ContextMeasurement;
  readonly contextUsed?: ContextMeasurement;
  readonly capacity?: ContextMeasurement;
  readonly sent?: { readonly characters: number; readonly bytes: number };
}
export interface ContextPolicy {
  readonly enabled: boolean;
  readonly warnRatio: number;
  readonly rotateRatio: number;
  readonly maxTurns: number;
}
export interface MonitorItem {
  readonly isolated?: boolean;
  readonly instructionId?: string;
  readonly id: string;
  readonly workspaceId: string;
  readonly ownerSessionId: string;
  readonly ownerTitle?: string;
  readonly title: string;
  readonly profile: {
    readonly id: string;
    readonly name: string;
    readonly provider: string;
    readonly model?: string;
  };
  readonly status: string;
  readonly revision: number;
  readonly updatedAt: number;
  readonly queued: number;
  readonly needsAttention: boolean;
  readonly observation?: ExternalObservation;
  readonly usage?: {
    readonly inputTokens: number;
    readonly outputTokens: number;
    readonly complete: boolean;
  };
}
export interface MonitorQuery {
  readonly epoch?: string;
  readonly after?: number;
  readonly cursor?: string;
}
export interface MonitorSnapshot {
  readonly epoch: string;
  readonly version: number;
  readonly reset: boolean;
  readonly items: readonly MonitorItem[];
  readonly total: number;
  readonly nextCursor?: string;
}
export interface ContextReading {
  readonly kind: 'context' | 'latest-input' | 'sent' | 'unknown';
  readonly value?: number;
  readonly percent?: number;
  readonly estimated?: boolean;
  readonly at?: number;
}

/** 计费累计不在此函数入参中，不能误算成窗口占用。 */
export function contextReadingOf(observation: ExternalObservation | undefined): ContextReading {
  if (!observation) {
    return { kind: 'unknown' };
  }
  const used = validMeasurement(observation.contextUsed, observation);
  const capacity = validMeasurement(observation.capacity, observation);
  if (used) {
    return {
      kind: 'context',
      value: used.value,
      at: used.at,
      estimated: used.precision === 'estimated',
      ...(capacity && capacity.value > 0
        ? { percent: Math.round((used.value / capacity.value) * 100) }
        : {}),
    };
  }
  const input = validMeasurement(observation.latestInput, observation);
  if (input) {
    return {
      kind: 'latest-input',
      value: input.value,
      at: input.at,
      estimated: input.precision === 'estimated',
    };
  }
  if (observation.sent && Number.isFinite(observation.sent.bytes) && observation.sent.bytes >= 0) {
    return { kind: 'sent', value: observation.sent.bytes };
  }
  return { kind: 'unknown' };
}

function validMeasurement(value: ContextMeasurement | undefined, observation: ExternalObservation) {
  return value &&
    Number.isFinite(value.value) &&
    value.value >= 0 &&
    value.generation === observation.generation &&
    value.instructionId === observation.instructionId
    ? value
    : undefined;
}

export const EXECUTION_PHASES: Readonly<Record<string, string>> = {
  queued: '排队中',
  preparing: '准备上下文',
  starting: '启动中',
  resuming: '恢复会话',
  running: '运行中',
  tool: '执行工具',
  'waiting-input': '等待补充信息',
  summarizing: '生成摘要',
  rebuilding: '重建会话',
  stopping: '停止中',
  completed: '已完成',
  failed: '执行失败',
  cancelled: '已停止',
  interrupted: '执行中断',
};

export function mergeMonitorItems(
  previous: readonly MonitorItem[],
  incoming: MonitorSnapshot,
): readonly MonitorItem[] {
  const rows = new Map((incoming.reset ? [] : previous).map((row) => [row.id, row]));
  for (const item of incoming.items) {
    if ((rows.get(item.id)?.revision ?? -1) <= item.revision) {
      rows.set(item.id, item);
    }
  }
  return [...rows.values()].sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));
}

export function executionPhase(
  status: string,
  observation: ExternalObservation | undefined,
  instructionId?: string,
) {
  if (status !== 'running') {
    return status;
  }
  return instructionId !== undefined && observation?.instructionId === instructionId
    ? observation.phase
    : 'running';
}
export function modelLabel(
  observation: ExternalObservation | undefined,
  configured: string | undefined,
) {
  if (observation?.reportedModel) {
    return `${observation.reportedModel} · 运行时报告`;
  }
  return configured ? `${configured} · 配置值` : '模型未提供';
}
