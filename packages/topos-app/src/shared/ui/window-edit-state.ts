import type { SurfaceCheckpoint, SurfaceLifecycleParticipant } from '@topos/plugin-ui-api';
export interface NavigationEditOwner {
  active(): boolean;
  readonly preserve?: (() => void) | undefined;
  readonly discard?: (() => void) | undefined;
  readonly focus?: (() => void) | undefined;
}
export interface WindowEditOptions {
  revision?: number;
  navigation?: NavigationEditOwner | undefined;
}
interface EditEntry {
  dirty: boolean;
  pendingWrites: number;
  revision: number;
  navigation: NavigationEditOwner | undefined;
}

/** 每个窗口独立保留草稿事实；失联及页面卸载不把已知草稿改报为空闲。 */
export class WindowEditState implements SurfaceLifecycleParticipant {
  private readonly entries = new Map<string, EditEntry>();
  private readonly listeners = new Set<() => void>();
  private revision = 0;
  private composing = false;
  private readonly freezes = new Set<symbol>();
  constructor(private readonly setInert: (value: boolean) => void = () => {}) {}
  update(id: string, dirty: boolean, pendingWrites: number, options: WindowEditOptions = {}) {
    const old = this.entries.get(id);
    const revision = options.revision ?? 0;
    if (
      old?.dirty === dirty &&
      old.pendingWrites === pendingWrites &&
      old.revision === revision &&
      old.navigation === options.navigation
    ) {
      return;
    }
    this.entries.set(id, { dirty, pendingWrites, revision, navigation: options.navigation });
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
    return this.acquireFreeze();
  }
  acquireFreeze() {
    const token = Symbol();
    this.freezes.add(token);
    this.setInert(true);
    return () => {
      this.freezes.delete(token);
      this.setInert(this.locked);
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
    return this.freezes.size > 0;
  }
  navigationState() {
    const entries = [...this.entries.values()].filter((entry) => entry.navigation?.active());
    return {
      revision: this.revision,
      dirty: entries.some((entry) => entry.dirty),
      composing: this.composing,
      pendingWrites: entries.reduce((sum, entry) => sum + entry.pendingWrites, 0),
      canPreserve: entries.every(
        (entry) => !entry.dirty || entry.navigation?.preserve !== undefined,
      ),
      canDiscard: entries.every((entry) => !entry.dirty || entry.navigation?.discard !== undefined),
    };
  }
  discardNavigation(revision: number, preserve = false) {
    const state = this.navigationState();
    if (
      revision !== state.revision ||
      state.composing ||
      state.pendingWrites > 0 ||
      !(preserve ? state.canPreserve : state.canDiscard) ||
      this.locked
    ) {
      return false;
    }
    for (const entry of this.entries.values()) {
      if (entry.dirty && entry.navigation?.active()) {
        if (preserve) {
          entry.navigation.preserve?.();
        } else {
          entry.navigation.discard?.();
        }
      }
    }
    return true;
  }
  focusNavigation() {
    const entry = [...this.entries.values()].find(
      (value) => value.navigation?.active() && value.navigation.focus,
    );
    entry?.navigation?.focus?.();
  }
}
export const windowEdits = new WindowEditState((value) => {
  if (typeof document !== 'undefined') {
    document.body.inert = value;
  }
});
