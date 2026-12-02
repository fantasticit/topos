/** 内容 owner 保留正文；承载层只聚合编辑状态与精确保存回执。 */
export interface SurfaceCheckpoint {
  readonly revision: number;
  readonly dirty: boolean;
  readonly composing: boolean;
  readonly pendingWrites: number;
}
export interface SurfaceLifecycleParticipant {
  read(): SurfaceCheckpoint;
  save?(): Promise<{ revision: number }>;
  discard?(): Promise<void>;
  freeze(): Promise<() => void>;
}
export interface LifecycleControlPort {
  call(method: string, params?: Record<string, unknown>): Promise<unknown>;
}
function checkedCheckpoint(participant: SurfaceLifecycleParticipant): SurfaceCheckpoint {
  const value = participant.read();
  if (
    !Number.isSafeInteger(value.revision) ||
    value.revision < 0 ||
    !Number.isSafeInteger(value.pendingWrites) ||
    value.pendingWrites < 0 ||
    typeof value.dirty !== 'boolean' ||
    typeof value.composing !== 'boolean'
  ) {
    throw new Error('内容状态无法确认。请保持窗口打开并重试。');
  }
  return value;
}
export class SurfaceLifecycleRegistry {
  private readonly entries = new Map<string, SurfaceLifecycleParticipant>();
  private frozen = false;
  private revision = 0;
  private digest = '';
  register(id: string, participant: SurfaceLifecycleParticipant): () => void {
    if (this.frozen || this.entries.has(id)) {
      throw new Error('内容登记暂时不可用。请取消退出检查后重试。');
    }
    this.entries.set(id, participant);
    return () => {
      if (this.entries.get(id) !== participant) {
        return;
      }
      const state = checkedCheckpoint(participant);
      if (this.frozen || state.dirty || state.composing || state.pendingWrites > 0) {
        throw new Error('内容尚未保存，无法离开。');
      }
      if (this.entries.get(id) === participant) {
        this.entries.delete(id);
      }
    };
  }
  checkpoint(): SurfaceCheckpoint {
    const snapshots = [...this.entries.values()].map((entry) => checkedCheckpoint(entry));
    const digest = JSON.stringify([[...this.entries.keys()], snapshots]);
    if (digest !== this.digest) {
      this.digest = digest;
      this.revision++;
    }
    return {
      revision: this.revision,
      dirty: snapshots.some((value) => value.dirty),
      composing: snapshots.some((value) => value.composing),
      pendingWrites: snapshots.reduce((sum, value) => sum + value.pendingWrites, 0),
    };
  }
  async leave(decision: 'save' | 'discard' | 'stay'): Promise<boolean> {
    if (decision === 'stay' || this.frozen) {
      return false;
    }
    for (const participant of this.entries.values()) {
      const before = checkedCheckpoint(participant);
      if (before.composing || before.pendingWrites > 0) {
        return false;
      }
      if (!before.dirty) {
        continue;
      }
      if (decision === 'discard') {
        if (participant.discard === undefined) {
          return false;
        }
        await participant.discard();
      } else {
        if (participant.save === undefined) {
          return false;
        }
        const saved = await participant.save();
        if (saved.revision !== checkedCheckpoint(participant).revision) {
          return false;
        }
      }
      if (checkedCheckpoint(participant).dirty) {
        return false;
      }
    }
    const after = this.checkpoint();
    return !after.dirty && !after.composing && after.pendingWrites === 0;
  }
  async freeze(allowDirty = false): Promise<() => void> {
    if (this.frozen) {
      throw new Error('窗口已经在进行退出检查。');
    }
    this.frozen = true;
    const releases: (() => void)[] = [];
    const release = () => {
      for (const unlock of releases.splice(0).reverse()) {
        try {
          unlock();
        } catch {
          /* 继续解除其他内容的屏障。 */
        }
      }
      this.frozen = false;
    };
    try {
      for (const participant of this.entries.values()) {
        releases.push(await participant.freeze());
      }
      const snapshot = this.checkpoint();
      if ((!allowDirty && snapshot.dirty) || snapshot.composing || snapshot.pendingWrites > 0) {
        throw new Error('窗口仍有未完成的编辑，请返回处理。');
      }
      return release;
    } catch (error) {
      release();
      throw error;
    }
  }
}

/** 调用者使用现有受信控制连接；本 API 不创建连接、不携带窗口自报身份。 */
export interface WindowLifecycleIdentity {
  windowId: string;
  recoveryKey: string;
  hostEpoch: string;
}

export async function connectWindowLifecycle(
  port: LifecycleControlPort,
  kind: 'main' | 'task' | 'content' | 'status' | 'monitor',
  recovery?: WindowLifecycleIdentity,
) {
  const response = (
    recovery === undefined
      ? await port.call('desktop.windows.register', { kind })
      : await port.call('desktop.windows.reconnect', {
          windowId: recovery.windowId,
          recoveryKey: recovery.recoveryKey,
        })
  ) as WindowLifecycleIdentity;
  const surfaces = new SurfaceLifecycleRegistry();
  let release: (() => void) | undefined;
  let barrierId: string | null = null;
  return {
    identity: response,
    windowId: response.windowId,
    surfaces,
    async markReady(privacyGeneration: number, covered: boolean, themeReady: boolean) {
      await port.call('desktop.windows.ready', {
        windowId: response.windowId,
        privacyGeneration,
        covered,
        themeReady,
      });
    },
    async publish() {
      await port.call('desktop.windows.checkpoint', {
        windowId: response.windowId,
        ...surfaces.checkpoint(),
      });
    },
    async synchronize() {
      const state = (await port.call('desktop.lifecycle.inspect')) as {
        barrierId: string | null;
        discardDrafts?: boolean;
      };
      if (state.barrierId === null) {
        release?.();
        release = undefined;
        barrierId = null;
        return;
      }
      if (barrierId === state.barrierId) {
        return;
      }
      release = await surfaces.freeze(state.discardDrafts === true);
      barrierId = state.barrierId;
      try {
        await port.call('desktop.windows.checkpoint', {
          windowId: response.windowId,
          barrierId,
          ...surfaces.checkpoint(),
        });
      } catch (error) {
        release();
        release = undefined;
        barrierId = null;
        throw error;
      }
    },
    detach() {
      release?.();
      release = undefined;
      barrierId = null;
    },
    async close() {
      await port.call('desktop.windows.close', { windowId: response.windowId });
      release?.();
      release = undefined;
    },
  };
}
