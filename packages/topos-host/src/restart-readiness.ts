import { HostError } from './errors.js';
import type { ToposHost } from './host.js';

export interface RestartParticipant {
  /** 默认覆盖窗口草稿；后台适配器必须显式覆盖派生运行与后台服务。 */
  readonly coverage?: 'client' | 'background';
  read(): Promise<readonly string[]>;
  /** 禁止新增未保存操作的短期屏障；未提供时只支持查询。 */
  prepare?(): Promise<() => void>;
}
export interface RestartReadiness {
  readonly ready: boolean;
  readonly blockers: readonly string[];
}
interface RestartState {
  readonly participants: Map<string, RestartParticipant>;
  preparing: boolean;
  generation: number;
}
const states = new WeakMap<ToposHost, RestartState>();
function stateOf(host: ToposHost): RestartState {
  let state = states.get(host);
  if (state === undefined) {
    state = { participants: new Map(), preparing: false, generation: 0 };
    states.set(host, state);
  }
  return state;
}
export function registerRestartParticipant(
  host: ToposHost,
  id: string,
  participant: RestartParticipant | RestartParticipant['read'],
): () => void {
  const state = stateOf(host);
  assertRestartAllowed(host);
  if (state.participants.has(id)) {
    throw new Error('RESTART_PARTICIPANT_DUPLICATE');
  }
  const entry = typeof participant === 'function' ? { read: participant } : participant;
  state.participants.set(id, entry);
  state.generation++;
  return () => {
    if (state.participants.get(id) === entry) {
      state.participants.delete(id);
      state.generation++;
    }
  };
}
function hostBlockers(host: ToposHost): string[] {
  const blockers = new Set<string>();
  if (host.runBudget.active > 0) {
    blockers.add('running');
  }
  for (const session of host.sessions.list()) {
    const live = host.sessions.get(session.sessionId);
    if (session.phase !== 'idle') {
      blockers.add('running');
    }
    if (live?.dispatchingId !== undefined) {
      blockers.add('dispatching');
    }
    if ((live?.inputQueue.length ?? 0) > 0) {
      blockers.add('queued');
    }
    if (host.requests.list(session.sessionId).length > 0) {
      blockers.add('approval');
    }
  }
  return [...blockers];
}
export async function readRestartReadiness(
  host: ToposHost,
  signal?: AbortSignal,
): Promise<RestartReadiness> {
  signal?.throwIfAborted();
  const state = stateOf(host);
  const generation = state.generation;
  const entries = [...state.participants.values()];
  const blockers = new Set(hostBlockers(host));
  if (!entries.some((entry) => (entry.coverage ?? 'client') === 'client')) {
    blockers.add('client-state-unknown');
  }
  if (!entries.some((entry) => entry.coverage === 'background')) {
    blockers.add('background-state-unknown');
  }
  for (const participant of entries) {
    try {
      for (const reason of await abortableRead(participant.read(), signal)) {
        blockers.add(reason);
      }
    } catch {
      signal?.throwIfAborted();
      blockers.add('participant-unavailable');
    }
  }
  for (const reason of hostBlockers(host)) {
    blockers.add(reason);
  }
  if (generation !== state.generation) {
    blockers.add('participant-changed');
  }
  return { ready: blockers.size === 0, blockers: [...blockers] };
}
export function assertRestartAllowed(host: ToposHost): void {
  if (stateOf(host).preparing) {
    throw new HostError(
      'RESTART_PREPARING',
      '应用正在准备重启。请取消重启或等待应用重新打开后重试。',
    );
  }
}
/** 调用方实际交接前持有全部屏障，失败或取消时必须释放。 */
export async function prepareRestart(
  host: ToposHost,
  signal?: AbortSignal,
): Promise<{ snapshot: RestartReadiness; release(): void }> {
  assertRestartAllowed(host);
  const state = stateOf(host);
  state.preparing = true;
  const generation = state.generation;
  const releases: (() => void)[] = [];
  let released = false;
  const release = () => {
    if (released) {
      return;
    }
    released = true;
    for (const unlock of releases.splice(0).reverse()) {
      try {
        unlock();
      } catch {
        /* 单个适配器故障不能阻止其余屏障释放。 */
      }
    }
    state.preparing = false;
  };
  try {
    for (const participant of state.participants.values()) {
      signal?.throwIfAborted();
      if (participant.prepare === undefined) {
        throw new HostError(
          'RESTART_BARRIER_UNAVAILABLE',
          '当前窗口尚未支持安全重启。请保存内容后重新打开应用。',
        );
      }
      releases.push(await prepareParticipant(() => participant.prepare!(), signal));
      signal?.throwIfAborted();
    }
    const snapshot = await readRestartReadiness(host, signal);
    if (generation !== state.generation) {
      throw new HostError('RESTART_PARTICIPANT_CHANGED', '应用窗口状态已变化。请重新确认重启。');
    }
    if (!snapshot.ready) {
      throw new HostError('RESTART_BUSY', '当前仍有未完成的操作。请处理任务和未保存内容后重试。');
    }
    return { snapshot, release };
  } catch (error) {
    release();
    throw error;
  }
}

/** 取消不等待失联参与者；迟到取得的屏障仍必须释放。 */
function prepareParticipant(
  prepare: () => Promise<() => void>,
  signal?: AbortSignal,
): Promise<() => void> {
  return new Promise((resolve, reject) => {
    let cancelled = signal?.aborted === true;
    const abort = () => {
      cancelled = true;
      reject(signal?.reason);
    };
    signal?.addEventListener('abort', abort, { once: true });
    if (cancelled) {
      signal?.removeEventListener('abort', abort);
      reject(signal?.reason);
      return;
    }
    void Promise.resolve()
      .then(prepare)
      .then(
        (release) => {
          signal?.removeEventListener('abort', abort);
          if (cancelled) {
            try {
              release();
            } catch {
              /* 取消后的单个释放失败不能生成未处理拒绝。 */
            }
          } else {
            resolve(release);
          }
        },
        (error: unknown) => {
          signal?.removeEventListener('abort', abort);
          reject(error);
        },
      );
  });
}

function abortableRead<T>(pending: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (signal === undefined) {
    return pending;
  }
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) {
      abort();
    }
    void pending.then(
      (value) => {
        signal.removeEventListener('abort', abort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', abort);
        reject(error);
      },
    );
  });
}
