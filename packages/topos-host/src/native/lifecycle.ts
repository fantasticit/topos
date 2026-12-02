import { handleDesktopPrivacy } from '../desktop-privacy-rpc.js';
import { SurfaceTransferRegistry } from './surface-transfer.js';
import { randomUUID } from 'node:crypto';
import type { ToposHost } from '../host.js';
import {
  prepareRestart,
  readRestartReadiness,
  registerRestartParticipant,
  type RestartParticipant,
} from '../restart-readiness.js';
import { NativeWindowRegistry, nativeError } from './window-registry.js';

export type LifecycleKind = 'quit' | 'restart';
export interface NativeLifecycleHandoff {
  /** 仅组合根装配的原生出口可以执行；返回表示完成交接，不表示启动成功。 */
  commit(kind: LifecycleKind): Promise<void>;
}
interface Prepared {
  token: string;
  owner: object;
  kind: LifecycleKind;
  expiresAt: number;
  release(): void;
  timer: ReturnType<typeof setTimeout>;
}
export class NativeLifecycle {
  readonly surfaces: SurfaceTransferRegistry;
  readonly epoch = randomUUID();
  readonly windows: NativeWindowRegistry;
  private prepared: Prepared | undefined;
  private preparing = false;
  private committing = false;
  private handed: Prepared | undefined;
  private handoff: NativeLifecycleHandoff | undefined;
  private readonly unregister: (() => void)[];
  private preparingOwner: object | undefined;
  private cancellation: AbortController | undefined;
  constructor(
    private readonly host: ToposHost,
    background: RestartParticipant,
  ) {
    this.windows = new NativeWindowRegistry(
      () => host.emitDesktop('appearance'),
      () => {
        const state = handleDesktopPrivacy(host, 'desktop.privacy.read', {});
        return 'phase' in state
          ? { generation: state.generation, covered: state.phase === 'covered' }
          : { generation: -1, covered: true };
      },
    );
    this.surfaces = new SurfaceTransferRegistry((owner, windowId) =>
      this.windows.requireReady(owner, windowId),
    );
    this.unregister = [
      registerRestartParticipant(host, 'native-windows', {
        read: async () => this.windows.blockers(),
        prepare: () => this.windows.freeze(),
      }),
      registerRestartParticipant(host, 'native-background', background),
      registerRestartParticipant(host, 'native-surface-transfers', {
        coverage: 'background',
        read: async () => (this.surfaces.read().moving > 0 ? ['surface-moving'] : []),
        prepare: async () => () => undefined,
      }),
    ];
  }
  registerWindow(owner: object, kind: string, signal?: AbortSignal) {
    return { ...this.windows.register(owner, kind, signal), hostEpoch: this.epoch };
  }
  reconnectWindow(owner: object, id: string, recoveryKey: string, signal?: AbortSignal) {
    return { ...this.windows.reconnect(owner, id, recoveryKey, signal), hostEpoch: this.epoch };
  }
  installHandoff(handoff: NativeLifecycleHandoff) {
    this.handoff = handoff;
  }
  async inspect(signal?: AbortSignal) {
    return {
      ...(await readRestartReadiness(this.host, signal)),
      ...this.windows.snapshot(),
      epoch: this.epoch,
      preparing:
        this.preparing ||
        this.committing ||
        this.prepared !== undefined ||
        this.handed !== undefined,
    };
  }
  async prepare(owner: object, kind: LifecycleKind, signal?: AbortSignal, discardDrafts = false) {
    signal?.throwIfAborted();
    if (
      this.preparing ||
      this.committing ||
      this.prepared !== undefined ||
      this.handed !== undefined
    ) {
      return nativeError('LIFECYCLE_BUSY', '已有退出检查正在进行。请取消后重试。');
    }
    const restoreDraftPolicy = discardDrafts ? this.windows.allowDraftDiscard() : () => {};
    let transferredPolicy = false;
    this.preparing = true;
    this.preparingOwner = owner;
    const cancellation = new AbortController();
    this.cancellation = cancellation;
    const abort = () => {
      cancellation.abort();
      this.windows.cancel('检查已取消，内容保持不变。');
    };
    signal?.addEventListener('abort', abort, { once: true });
    try {
      const initial = await readRestartReadiness(this.host, cancellation.signal);
      if (!initial.ready) {
        return nativeError('LIFECYCLE_BLOCKED', '仍有未完成操作。请处理任务与未保存内容后重试。');
      }
      signal?.throwIfAborted();
      cancellation.signal.throwIfAborted();
      const barrier = await prepareRestart(this.host, cancellation.signal);
      if (cancellation.signal.aborted || signal?.aborted) {
        barrier.release();
        cancellation.signal.throwIfAborted();
        signal?.throwIfAborted();
      }
      const token = randomUUID();
      const expiresAt = Date.now() + 30_000;
      const timer = setTimeout(() => this.clear(), 30_000);
      timer.unref();
      this.prepared = {
        token,
        owner,
        kind,
        expiresAt,
        release: () => {
          barrier.release();
          restoreDraftPolicy();
        },
        timer,
      };
      transferredPolicy = true;
      signal?.addEventListener(
        'abort',
        () => {
          if (this.prepared?.token === token || this.handed?.token === token) {
            this.clear();
          }
        },
        { once: true },
      );
      return { token, expiresAt, hostEpoch: this.epoch, kind };
    } finally {
      if (!transferredPolicy) {
        restoreDraftPolicy();
      }
      this.preparing = false;
      this.preparingOwner = undefined;
      this.cancellation = undefined;
      signal?.removeEventListener('abort', abort);
    }
  }
  cancel(owner: object, token?: string) {
    if (this.committing || this.handed !== undefined) {
      return nativeError('LIFECYCLE_COMMITTING', '退出交接已经开始。请等待完成。');
    }
    if (this.preparingOwner !== undefined && this.preparingOwner !== owner) {
      return nativeError('LIFECYCLE_OWNER_MISMATCH', '请在发起退出检查的原窗口中取消。');
    }
    if (this.prepared !== undefined) {
      this.require(owner, token ?? '');
    }
    this.cancellation?.abort();
    this.windows.cancel('检查已取消，内容保持不变。');
    this.clear();
    return { cancelled: true };
  }
  async commit(owner: object, token: string) {
    const prepared = this.require(owner, token);
    this.prepared = undefined;
    this.committing = true;
    try {
      if (this.handoff === undefined) {
        return nativeError(
          'NATIVE_HANDOFF_UNAVAILABLE',
          '当前没有可用的原生退出通道。请保持应用打开后重试。',
        );
      }
      if (
        !(await readRestartReadiness(this.host, owner instanceof AbortSignal ? owner : undefined))
          .ready
      ) {
        return nativeError('LIFECYCLE_CHANGED', '任务或窗口状态已变化。请重新检查。');
      }
      // 在第一次异步交接前消费，重放不得触发第二次原生操作。
      if (prepared.expiresAt <= Date.now() || !this.windows.barrierActive) {
        return nativeError('LIFECYCLE_TOKEN_INVALID', '退出检查已过期。请重新检查。');
      }
      await this.handoff.commit(prepared.kind);
      return { handedOff: true };
    } finally {
      this.committing = false;
      clearTimeout(prepared.timer);
      prepared.release();
      if (this.prepared === prepared) {
        this.prepared = undefined;
      }
    }
  }
  async authorizeHandoff(owner: object, token: string) {
    const entry = this.require(owner, token);
    this.prepared = undefined;
    this.committing = true;
    try {
      if (
        !(await readRestartReadiness(this.host, owner instanceof AbortSignal ? owner : undefined))
          .ready
      ) {
        return nativeError('LIFECYCLE_CHANGED', '任务或窗口已变化。请重新检查。');
      }
      if (entry.expiresAt <= Date.now() || !this.windows.barrierActive) {
        return nativeError('LIFECYCLE_TOKEN_INVALID', '退出检查已过期。请重新检查。');
      }
      this.handed = entry;
      return { authorized: true, kind: entry.kind, hostEpoch: this.epoch };
    } catch (error) {
      clearTimeout(entry.timer);
      entry.release();
      throw error;
    } finally {
      this.committing = false;
    }
  }
  private require(owner: object, token: string): Prepared {
    const entry = this.prepared;
    if (
      entry === undefined ||
      entry.owner !== owner ||
      entry.token !== token ||
      entry.expiresAt <= Date.now()
    ) {
      return nativeError('LIFECYCLE_TOKEN_INVALID', '退出检查已过期。请重新检查后重试。');
    }
    return entry;
  }
  private clear() {
    const entry = this.prepared ?? this.handed;
    this.handed = undefined;
    this.prepared = undefined;
    if (entry !== undefined) {
      clearTimeout(entry.timer);
      entry.release();
    }
  }
  dispose() {
    this.windows.cancel('应用正在关闭。');
    this.clear();
    for (const release of this.unregister) {
      release();
    }
  }
}
const services = new WeakMap<ToposHost, NativeLifecycle>();
export function nativeLifecycleOf(
  host: ToposHost,
  background?: RestartParticipant,
): NativeLifecycle {
  let service = services.get(host);
  if (service === undefined) {
    if (background === undefined) {
      return nativeError('LIFECYCLE_NOT_INSTALLED', '退出检查尚未就绪。请等待连接恢复。');
    }
    service = new NativeLifecycle(host, background);
    services.set(host, service);
  }
  return service;
}
