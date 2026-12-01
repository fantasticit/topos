import type { ExternalProvider, ProviderEvent } from './ports.js';
import { record } from './providers/shared.js';
import type { ExternalTask } from './task-types.js';

/** 宿主恢复、取消和存储失败也必须与执行器终态得到相同的观测结局。 */
export function reconcileTaskObservation(task: ExternalTask): ExternalTask {
  const observation = task.observation;
  const historical = task.turns?.find((turn) => turn.id === observation?.instructionId);
  if (
    !observation ||
    (historical?.finishedAt !== undefined &&
      historical.status === observation.phase &&
      observation.health === 'disconnected') ||
    !['completed', 'failed', 'cancelled', 'interrupted'].includes(task.status) ||
    (observation.phase === task.status && observation.health === 'disconnected')
  ) {
    return task;
  }
  const ended: ExternalAgentObservation = {
    ...observation,
    phase: task.status as ExecutionPhase,
    health: 'disconnected',
    version: observation.version + 1,
  };
  return {
    ...task,
    observation: ended,
    ...(task.turns
      ? {
          turns: task.turns.map((turn) =>
            turn.id === observation.instructionId ? { ...turn, observation: ended } : turn,
          ),
        }
      : {}),
  };
}

export type ExecutionPhase =
  | 'queued'
  | 'preparing'
  | 'starting'
  | 'resuming'
  | 'running'
  | 'tool'
  | 'waiting-input'
  | 'summarizing'
  | 'rebuilding'
  | 'stopping'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'interrupted';

export interface ContextMeasurement {
  readonly value: number;
  readonly source: 'provider' | 'configuration' | 'estimate';
  readonly precision: 'reported' | 'estimated';
  readonly at: number;
  readonly instructionId: string;
  readonly generation: number;
}

export interface ExternalAgentObservation {
  readonly version: number;
  readonly generation: number;
  readonly instructionId: string;
  readonly phase: ExecutionPhase;
  readonly lastActivityAt: number;
  readonly health: 'connected' | 'unknown' | 'disconnected';
  readonly latestInput?: ContextMeasurement;
  readonly contextUsed?: ContextMeasurement;
  readonly capacity?: ContextMeasurement;
  readonly reportedModel?: string;
  readonly sent?: { readonly characters: number; readonly bytes: number };
}

export interface ObservationInput {
  readonly provider: ExternalProvider;
  readonly instructionId: string;
  readonly generation: number;
  readonly at: number;
  readonly event: ProviderEvent;
}

function measurement(value: unknown, input: ObservationInput): ContextMeasurement | undefined {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    return undefined;
  }
  return {
    value,
    source: 'provider',
    precision: 'reported',
    at: input.at,
    instructionId: input.instructionId,
    generation: input.generation,
  };
}

/** 模型单次输入与累计计费分开；没有明确窗口占用事件就不推算占用百分比。 */
export function observeProviderEvent(
  previous: ExternalAgentObservation | undefined,
  input: ObservationInput,
): ExternalAgentObservation {
  const same =
    previous?.generation === input.generation && previous.instructionId === input.instructionId;
  const base: ExternalAgentObservation = {
    ...(same ? previous : {}),
    version: (previous?.version ?? 0) + 1,
    generation: input.generation,
    instructionId: input.instructionId,
    phase: same ? previous.phase : 'running',
    health: 'connected',
    lastActivityAt: input.at,
  };
  const event = input.event;
  if (event.kind === 'terminal') {
    return { ...base, phase: event.status, health: 'disconnected' };
  }
  if (event.kind === 'text') {
    return { ...base, phase: 'running' };
  }
  if (event.kind === 'tool' || event.kind === 'thinking' || event.kind === 'usage') {
    return { ...base, ...structuredObservation(event, input) };
  }
  if (event.kind !== 'observation') {
    return base;
  }
  const update = providerObservation(record(event.data), input);
  if (update.reportedModel !== undefined && update.reportedModel !== base.reportedModel) {
    const cleared = { ...base };
    delete cleared.latestInput;
    delete cleared.contextUsed;
    delete cleared.capacity;
    return { ...cleared, ...update };
  }
  return { ...base, ...update };
}

/**
 * 适配器已定形的事件对观测的作用，与它们在旧观察里的原形一一对应：
 * 工具开始 → 工具相位；公开思考 → 运行中（Codex 的推理摘要此前不改相位，照旧）；
 * 用量 → 最近一次模型输入与上下文窗口（窗口为 0 视同没报）。
 */
function structuredObservation(
  event: Extract<ProviderEvent, { kind: 'tool' | 'thinking' | 'usage' }>,
  input: ObservationInput,
): Partial<ExternalAgentObservation> {
  if (event.kind === 'tool') {
    return event.phase === 'start' ? { phase: 'tool' } : {};
  }
  if (event.kind === 'thinking') {
    return input.provider === 'codex' ? {} : { phase: 'running' };
  }
  const latestInput = measurement(event.latestInputTokens, input);
  const capacity = measurement(event.contextWindow, input);
  return {
    ...(latestInput ? { latestInput } : {}),
    ...(capacity && capacity.value > 0 ? { capacity } : {}),
  };
}

function providerObservation(
  raw: Record<string, unknown>,
  input: ObservationInput,
): Partial<ExternalAgentObservation> {
  if (raw.type === 'provider-model' && typeof raw.model === 'string') {
    return { reportedModel: raw.model };
  }
  if (input.provider === 'codex') {
    return codexObservation(raw, input);
  }
  if (input.provider === 'claude') {
    return claudeObservation(raw, input);
  }
  // AGY 是独立协议；步骤/整轮计费不等于单次模型输入，也不解析 Gemini 字段。
  if (input.provider === 'antigravity') {
    return {};
  }
  // Gemini result.stats 是整轮用量，不能冒充最后一次模型输入。
  return {
    ...(raw.type === 'tool_use' ? { phase: 'tool' as const } : {}),
    ...(raw.type === 'tool_result' ? { phase: 'running' as const } : {}),
    ...(raw.type === 'init' && typeof raw.model === 'string' ? { reportedModel: raw.model } : {}),
  };
}

function codexObservation(
  raw: Record<string, unknown>,
  input: ObservationInput,
): Partial<ExternalAgentObservation> {
  const params = record(raw.params);
  if (raw.method === 'thread/tokenUsage/updated') {
    const usage = record(params.tokenUsage);
    const latestInput = measurement(record(usage.last).inputTokens, input);
    const capacity = measurement(usage.modelContextWindow, input);
    return {
      ...(latestInput ? { latestInput } : {}),
      ...(capacity && capacity.value > 0 ? { capacity } : {}),
    };
  }
  const item = record(params.item);
  return {
    ...(raw.method === 'item/started' && item.type !== 'agentMessage' && item.type !== 'reasoning'
      ? { phase: 'tool' as const }
      : {}),
    ...(raw.method === 'thread/started' && typeof record(params.thread).model === 'string'
      ? { reportedModel: String(record(params.thread).model) }
      : {}),
  };
}

function claudeObservation(
  raw: Record<string, unknown>,
  input: ObservationInput,
): Partial<ExternalAgentObservation> {
  const event = raw.type === 'stream_event' ? record(raw.event) : raw;
  const usage = record(record(event.message).usage);
  const counts = [
    usage.input_tokens,
    usage.cache_read_input_tokens ?? 0,
    usage.cache_creation_input_tokens ?? 0,
  ];
  const latestInput =
    event.type === 'message_start' &&
    counts.every((value) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0)
      ? measurement(
          (counts as number[]).reduce((sum, value) => sum + value, 0),
          input,
        )
      : undefined;
  return {
    ...(latestInput ? { latestInput } : {}),
    ...(event.type === 'message_start' ||
    (event.type === 'content_block_delta' &&
      ['thinking_delta', 'text_delta'].includes(String(record(event.delta).type)))
      ? { phase: 'running' as const }
      : {}),
    ...(event.type === 'content_block_start' && record(event.content_block).type === 'tool_use'
      ? { phase: 'tool' as const }
      : {}),
    ...(raw.type === 'system' && raw.subtype === 'init' && typeof raw.model === 'string'
      ? { reportedModel: raw.model }
      : {}),
  };
}
