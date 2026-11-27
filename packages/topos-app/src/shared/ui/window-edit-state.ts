import type { SurfaceCheckpoint, SurfaceLifecycleParticipant } from '@topos/plugin-ui-api';

/** 每个窗口独立保留草稿事实；失联及页面卸载不把已知草稿改报为空闲。 */
export class WindowEditState implements SurfaceLifecycleParticipant {
  private readonly entries = new Map<string, { dirty: boolean; pendingWrites: number }>();
  private readonly listeners = new Set<() => void>();
  private revision = 0;
  private composing = false;
  private frozen = false;
  constructor(private readonly setInert: (value: boolean) => void = () => {}) {}
  update(id: string, dirty: boolean, pendingWrites: number) {
    const old = this.entries.get(id);
    if (old?.dirty === dirty && old.pendingWrites === pendingWrites) {
      return;
    }
    this.entries.set(id, { dirty, pendingWrites });
    this.changed();
  }
  remove(id: string) {
    const old = this.entries.get(id);
    if (old?.dirty || old?.pendingWrites) {
      return;
    }
    this.entries.delete(id);
    this.changed();
  }
  composition(value: boolean) {
    if (this.composing !== value) {
      this.composing = value;
      this.changed();
    }
  }
  read(): SurfaceCheckpoint {
    const entries = [...this.entries.values()];
    return {
      revision: this.revision,
      dirty: entries.some((entry) => entry.dirty),
      composing: this.composing,
      pendingWrites: entries.reduce((sum, entry) => sum + entry.pendingWrites, 0),
    };
  }
  async freeze() {
    this.frozen = true;
    this.setInert(true);
    return () => {
      this.frozen = false;
      this.setInert(false);
    };
  }
  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
  private changed() {
    this.revision++;
    // 已冻结时的程序更新也必须通知宿主，使旧检查点失效。
    for (const listener of this.listeners) {
      listener();
    }
  }
  get locked() {
    return this.frozen;
  }
}
export const windowEdits = new WindowEditState((value) => {
  if (typeof document !== 'undefined') {
    document.body.inert = value;
  }
});
