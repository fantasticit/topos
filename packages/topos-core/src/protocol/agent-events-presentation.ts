/**
 * **`agent-events` 展示判定：插件封存一段原样重放的 agent 帧。**
 *
 * 写入期由插件（经平台的呈现端口，或在自己追加的扩展事件上内联）封存在
 * `uiPresentation` 里；重放时平台把这些帧当普通 agent 事件展开，**不知道也不问**它们
 * 来自哪个插件。这取代了「重放时回调在线 owner 投影器」那条路：owner 停用、换代或
 * 根本不在这个宿主里时，同一段日志照样重放出同样的帧。
 *
 * 平台只守四件事：
 *  1. 帧必须是带类型的对象，且不得冒充运行生命周期（`run.started` / `run.finished`
 *     由平台自己发，插件伪造会让界面以为一次运行开始或结束了）；
 *  2. `runId` 只决定重放时这些帧归入哪一轮，平台用一个中性包裹帧携带它；
 *  3. `correlation.key` 平台不解释，原样交给消费方归并；
 *  4. `portable` 只许协议已知事件——它是给不认识插件私有帧的宿主（终端）用的等价呈现，
 *     再夹带私有帧就失去了意义；
 *  5. `transcript: false`：这段帧由别处承载（例如派活方自己的卡片），只留作记录、供写入方
 *     回读——重放时平台不把它展开进转录。判据只在这条事实上，刷新重连与重开会话同一个答案。
 */
import {
  isAgentEventType,
  unknownAgentEvent,
  type AgentEvent,
  type UnknownAgentEvent,
} from './events.js';

/** 一条展示判定最多封存多少帧：防一条事件把整段重放撑爆，不是实测上限。 */
export const AGENT_EVENTS_PRESENTATION_LIMIT = 64;

/** 由平台发出、插件不得冒充的运行生命周期帧。 */
const PLATFORM_LIFECYCLE_TYPES: ReadonlySet<string> = new Set(['run.started', 'run.finished']);

export interface AgentEventsPresentationV1 {
  readonly version: 1;
  readonly kind: 'agent-events';
  /** 插件私有帧（可含 `$unknown`）；平台原样重放，不解释来源。 */
  readonly events: readonly AgentEvent[];
  /** 重放时这些帧归入的轮次标识；缺省归入整段会话的重放运行。 */
  readonly runId?: string;
  /** 归并键：平台不解释，交给消费方把同键的帧并在一起。 */
  readonly correlation?: { readonly key: string };
  /** 只含协议已知事件的等价呈现，供不认识私有帧的宿主（终端）使用。 */
  readonly portable?: readonly AgentEvent[];
  /** `false` 即只留作记录、重放不进转录（缺省进转录）。只认 `false`。 */
  readonly transcript?: false;
}

type Raw = Readonly<Record<string, unknown>>;

function recordOf(value: unknown): Raw | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Raw)
    : undefined;
}

function nonEmpty(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function frameOf(value: unknown, portable: boolean): AgentEvent | undefined {
  const raw = recordOf(value);
  const type = raw?.type;
  if (raw === undefined || !nonEmpty(type) || PLATFORM_LIFECYCLE_TYPES.has(type)) {
    return undefined;
  }
  if (portable && !isAgentEventType(type)) {
    return undefined;
  }
  return raw as unknown as AgentEvent;
}

function framesOf(value: unknown, portable: boolean): readonly AgentEvent[] | undefined {
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    value.length > AGENT_EVENTS_PRESENTATION_LIMIT
  ) {
    return undefined;
  }
  const frames = value.map((item) => frameOf(item, portable));
  return frames.every((frame) => frame !== undefined) ? (frames as AgentEvent[]) : undefined;
}

function correlationOf(value: unknown): { readonly key: string } | undefined | null {
  if (value === undefined) {
    return undefined;
  }
  const raw = recordOf(value);
  return raw !== undefined && Object.keys(raw).every((key) => key === 'key') && nonEmpty(raw.key)
    ? { key: raw.key }
    : null;
}

const KEYS = ['version', 'kind', 'events', 'runId', 'correlation', 'portable', 'transcript'];

/** 严格读取一份 `agent-events` 判定；任何一格不合规整份拒收（`undefined`）。 */
export function agentEventsPresentationOf(raw: Raw): AgentEventsPresentationV1 | undefined {
  if (!Object.keys(raw).every((key) => KEYS.includes(key))) {
    return undefined;
  }
  const events = framesOf(raw.events, false);
  const portable = raw.portable === undefined ? undefined : framesOf(raw.portable, true);
  const correlation = correlationOf(raw.correlation);
  if (
    events === undefined ||
    (raw.portable !== undefined && portable === undefined) ||
    (raw.runId !== undefined && !nonEmpty(raw.runId)) ||
    (raw.transcript !== undefined && raw.transcript !== false) ||
    correlation === null
  ) {
    return undefined;
  }
  return {
    version: 1,
    kind: 'agent-events',
    events,
    ...(raw.runId === undefined ? {} : { runId: raw.runId as string }),
    ...(correlation === undefined ? {} : { correlation }),
    ...(portable === undefined ? {} : { portable }),
    ...(raw.transcript === false ? { transcript: false as const } : {}),
  };
}

/**
 * 重放时携带轮次标识的中性包裹帧。客户端按 `runId` 把内层帧归入那一轮，
 * 网络去重仍按重放运行计数（见 App 的转录折叠）。类型名不属于任何插件。
 */
export const RUN_SCOPED_REPLAY_FRAME_TYPE = 'topos.replay.run-scoped-frame';

export function runScopedReplayFrame(event: AgentEvent, runId: string): UnknownAgentEvent {
  return unknownAgentEvent(RUN_SCOPED_REPLAY_FRAME_TYPE, {
    type: RUN_SCOPED_REPLAY_FRAME_TYPE,
    event,
    runId,
  });
}

/** 认回包裹帧：形状不对一律 `undefined`，由调用方按普通帧处理。 */
export function runScopedReplayFrameOf(
  event: unknown,
): { readonly event: AgentEvent; readonly runId: string } | undefined {
  const raw = recordOf(event);
  const payload = recordOf(raw?.payload);
  if (
    raw?.type !== '$unknown' ||
    raw.unknownType !== RUN_SCOPED_REPLAY_FRAME_TYPE ||
    payload === undefined ||
    !nonEmpty(payload.runId) ||
    recordOf(payload.event) === undefined
  ) {
    return undefined;
  }
  return { event: payload.event as AgentEvent, runId: payload.runId };
}
