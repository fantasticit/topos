import { randomUUID } from 'node:crypto';
import { HostError } from '../errors.js';
import { objectOf, onlyKeys, revisionOf } from '../local-document.js';

export interface WindowCheckpoint {
  revision: number;
  dirty: boolean;
  composing: boolean;
  pendingWrites: number;
}
interface WindowEntry {
  id: string;
  recoveryKey: string;
  generation: string;
  owner: object;
  kind: string;
  online: boolean;
  checkpoint?: WindowCheckpoint;
  disconnectedAt?: number;
  readyGeneration?: number;
  barrierId?: string;
  settle?: ((release: () => void) => void) | undefined;
  reject?: ((reason: Error) => void) | undefined;
}
export function nativeError(code: string, message: string): never {
  throw new HostError(code, message);
}
export function checkpointOf(raw: unknown): WindowCheckpoint {
  const value = objectOf(raw);
  onlyKeys(value, ['revision', 'dirty', 'composing', 'pendingWrites']);
  if (typeof value.dirty !== 'boolean' || typeof value.composing !== 'boolean') {
    return nativeError('INVALID_PARAMS', '编辑状态无效。请重新读取窗口后重试。');
  }
  return {
    revision: revisionOf(value.revision),
    dirty: value.dirty,
    composing: value.composing,
    pendingWrites: revisionOf(value.pendingWrites),
  };
}
export class NativeWindowRegistry {
  private readonly windows = new Map<string, WindowEntry>();
  private locked = false;
  private discardDrafts = false;
  allowDraftDiscard() {
    this.discardDrafts = true;
    return () => {
      this.discardDrafts = false;
    };
  }
  private barrier: string | undefined;
  constructor(
    private readonly changed: () => void,
    private readonly privacy: () => { generation: number; covered: boolean } = () => ({
      generation: 0,
      covered: false,
    }),
  ) {}

  register(owner: object, kind: string, signal?: AbortSignal) {
    if (this.locked || signal?.aborted || this.windows.size >= 64) {
      return nativeError(
        'WINDOW_REGISTRATION_BLOCKED',
        '窗口暂时无法登记。请取消重启或重新连接后重试。',
      );
    }
    if (!['main', 'task', 'content', 'status', 'monitor'].includes(kind)) {
      return nativeError('INVALID_PARAMS', '窗口类型无效。请更新应用后重试。');
    }
    const entry: WindowEntry = {
      id: randomUUID(),
      recoveryKey: randomUUID(),
      generation: randomUUID(),
      owner,
      kind,
      online: true,
    };
    this.windows.set(entry.id, entry);
    signal?.addEventListener(
      'abort',
      () => {
        entry.online = false;
        entry.disconnectedAt = Date.now();
        entry.reject?.(new Error('窗口连接已中断，请重新连接。'));
        this.changed();
      },
      { once: true },
    );
    return {
      windowId: entry.id,
      generation: entry.generation,
      recoveryKey: entry.recoveryKey,
      privacy: this.privacy(),
    };
  }

  reconnect(owner: object, id: string, recoveryKey: string, signal?: AbortSignal) {
    const entry = this.windows.get(id);
    if (
      this.locked ||
      signal?.aborted ||
      entry === undefined ||
      entry.online ||
      entry.recoveryKey !== recoveryKey
    ) {
      return nativeError(
        'WINDOW_RECOVERY_REJECTED',
        '无法恢复该窗口。请保留内容并重新连接后重试。',
      );
    }
    entry.owner = owner;
    entry.online = true;
    delete entry.disconnectedAt;
    entry.generation = randomUUID();
    entry.recoveryKey = randomUUID();
    delete entry.checkpoint;
    delete entry.readyGeneration;
    signal?.addEventListener(
      'abort',
      () => {
        entry.online = false;
        entry.disconnectedAt = Date.now();
        entry.reject?.(new Error('窗口已断开。'));
        this.changed();
      },
      { once: true },
    );
    return {
      windowId: id,
      generation: entry.generation,
      recoveryKey: entry.recoveryKey,
      privacy: this.privacy(),
    };
  }
  checkpoint(owner: object, id: string, next: WindowCheckpoint, barrierId?: string) {
    const entry = this.require(owner, id);
    if (entry.checkpoint !== undefined && next.revision < entry.checkpoint.revision) {
      return nativeError('WINDOW_REVISION_CONFLICT', '编辑内容已更新。请读取最新内容后重试。');
    }
    if (this.locked && (barrierId !== this.barrier || entry.settle === undefined)) {
      // 冻结后出现新输入，立即使旧检查点失效，不能只拒收后沿用旧的空闲事实。
      if (entry.checkpoint === undefined || next.revision > entry.checkpoint.revision) {
        entry.checkpoint = { ...next };
        this.cancel('编辑内容已变化，请重新检查。');
      }
      return nativeError('WINDOW_BARRIER_CONFLICT', '窗口检查已过期。请取消后重新检查。');
    }
    entry.checkpoint = { ...next };
    if (this.locked) {
      if (this.blockersFor(entry).length > 0) {
        entry.reject?.(new Error('窗口仍有未保存内容，请返回编辑。'));
      } else {
        const settle = entry.settle;
        entry.settle = undefined;
        settle?.(() => {
          delete entry.barrierId;
        });
      }
    }
    return { revision: next.revision };
  }

  remove(owner: object, id: string) {
    const entry = this.require(owner, id);
    if (this.locked || this.blockersFor(entry).length > 0) {
      return nativeError('WINDOW_BUSY', '窗口仍有未完成的操作。请保存后重试。');
    }
    this.windows.delete(id);
    return { removed: true };
  }

  ready(owner: object, id: string, generation: number, covered: boolean, themeReady: boolean) {
    const entry = this.require(owner, id);
    const privacy = this.privacy();
    if (!themeReady || privacy.generation !== generation || (privacy.covered && !covered)) {
      return nativeError(
        'WINDOW_PRESENTATION_STALE',
        '窗口外观或隐私状态尚未准备就绪。请重新同步。',
      );
    }
    entry.readyGeneration = generation;
    return { ready: true, generation };
  }
  requireReady(owner: object, id: string) {
    const entry = this.require(owner, id);
    if (
      this.locked ||
      this.blockersFor(entry).length > 0 ||
      entry.readyGeneration !== this.privacy().generation
    ) {
      return nativeError('WINDOW_NOT_READY', '窗口尚未准备就绪。请保存内容并等待连接恢复。');
    }
  }
  get barrierActive() {
    return this.locked;
  }
  snapshot() {
    return {
      barrierId: this.barrier ?? null,
      discardDrafts: this.discardDrafts,
      windows: [...this.windows.values()].map(({ id, kind, online, checkpoint }) => ({
        windowId: id,
        kind,
        online,
        checkpoint: checkpoint === undefined ? null : { ...checkpoint },
      })),
    };
  }
  blockers(): string[] {
    return [...new Set([...this.windows.values()].flatMap((entry) => this.blockersFor(entry)))];
  }
  private blockersFor(entry: WindowEntry): string[] {
    const state = entry.checkpoint;
    if (!entry.online) {
      if (Date.now() - (entry.disconnectedAt ?? Date.now()) < 10_000) {
        return ['window-unavailable'];
      }
      // 失联输入与前端写入标志不代表仍在运行；已知草稿仍需显式放弃。
      return state?.dirty && !this.discardDrafts ? ['dirty'] : [];
    }
    if (state === undefined) {
      return ['window-state-unknown'];
    }
    return [
      state.dirty && !this.discardDrafts ? 'dirty' : '',
      state.composing ? 'composing' : '',
      state.pendingWrites > 0 ? 'writing' : '',
    ].filter(Boolean);
  }
  private require(owner: object, id: string) {
    const entry = this.windows.get(id);
    if (entry === undefined || entry.owner !== owner || !entry.online) {
      return nativeError('WINDOW_UNAVAILABLE', '无法确认窗口归属。请重新打开窗口后重试。');
    }
    return entry;
  }
  async freeze(): Promise<() => void> {
    this.locked = true;
    const barrierId = randomUUID();
    this.barrier = barrierId;
    const pending = [...this.windows.values()]
      .filter((entry) => entry.online)
      .map(
        (entry) =>
          new Promise<() => void>((resolve, reject) => {
            entry.barrierId = barrierId;
            entry.settle = resolve;
            entry.reject = reject;
          }),
      );
    this.changed();
    const timeout = setTimeout(() => this.cancel('窗口未及时确认，请重新连接后重试。'), 5_000);
    timeout.unref();
    try {
      await Promise.all(pending);
      clearTimeout(timeout);
      return () => {
        clearTimeout(timeout);
        this.unlock();
      };
    } catch (error) {
      clearTimeout(timeout);
      this.unlock();
      throw error;
    }
  }
  cancel(message: string) {
    for (const entry of this.windows.values()) {
      entry.reject?.(new Error(message));
    }
    this.unlock();
  }
  private unlock() {
    this.locked = false;
    this.barrier = undefined;
    for (const entry of this.windows.values()) {
      entry.settle = undefined;
      entry.reject = undefined;
      delete entry.barrierId;
    }
    this.changed();
  }
}
