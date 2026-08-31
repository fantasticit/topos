import type { SummonKind, SummonRef } from '@topos/core/protocol';
import type { UiServices } from '@topos/ui-extension';
import { asSummonCatalog, type SummonCard } from './summon-catalog.js';

export interface SummonSnapshot {
  readonly cards: readonly SummonCard[];
  readonly summoned: SummonRef | null;
  readonly error?: string | undefined;
}

/** 控制面和竞态保护留在插件；宿主只提供显式会话准备操作。 */
export class SummonController {
  private state: SummonSnapshot = { cards: [], summoned: null };
  private workspaceId: string | undefined;
  private sessionId: string | undefined;
  private generation = 0;
  private selection = 0;
  private disposed = false;
  private pendingWrites = 0;
  private writes: Promise<void> = Promise.resolve();
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly owner: string,
    private readonly kind: SummonKind,
    private services: UiServices,
  ) {}

  private publish(patch: Partial<SummonSnapshot>): void {
    if (this.disposed) {
      return;
    }
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) {
      listener();
    }
  }

  private async call(method: string, params?: Record<string, unknown>): Promise<unknown> {
    if (this.services.control === undefined) {
      throw new Error('后台服务尚未连接。请连接后重试。');
    }
    return this.services.control.call(`${this.owner}.${method}`, params);
  }

  readonly refreshCatalog = async (): Promise<void> => {
    if (this.workspaceId === undefined || this.workspaceId === '') {
      return;
    }
    const revision = this.generation;
    let raw: unknown;
    try {
      raw = await this.call('list', { workspaceId: this.workspaceId });
    } catch (failure) {
      if (revision === this.generation && !this.disposed) {
        this.publish({ error: failure instanceof Error ? failure.message : String(failure) });
      }
      throw failure;
    }
    if (revision !== this.generation || this.disposed) {
      return;
    }
    const catalog = asSummonCatalog(
      Array.isArray(raw) ? { [this.kind === 'expert' ? 'experts' : 'teams']: raw } : raw,
    );
    this.publish({
      cards: this.kind === 'expert' ? catalog.experts : catalog.teams,
      error: undefined,
    });
  };

  readonly refreshCurrent = async (): Promise<void> => {
    if (
      this.workspaceId === undefined ||
      this.workspaceId === '' ||
      this.sessionId === undefined ||
      this.pendingWrites > 0
    ) {
      return;
    }
    const revision = this.generation;
    const request = this.selection;
    const raw = await this.call('current', {
      workspaceId: this.workspaceId,
      sessionId: this.sessionId,
    });
    if (
      revision !== this.generation ||
      request !== this.selection ||
      this.pendingWrites > 0 ||
      this.disposed
    ) {
      return;
    }
    const value = (raw as { summoned?: SummonRef } | null)?.summoned;
    this.publish({
      summoned: value?.kind === this.kind && typeof value.id === 'string' ? value : null,
    });
  };

  private writeSelection(ref: SummonRef | null, prompt?: string): Promise<void> {
    const request = ++this.selection;
    const revision = this.generation;
    const requestedWorkspace = this.workspaceId;
    const requestedSession = this.sessionId;
    const target = this.services;
    this.pendingWrites += 1;
    const operation = this.writes.then(async () => {
      if (target.sessions === undefined || target.control === undefined) {
        throw new Error('当前宿主无法准备会话。请连接后台服务后重试。');
      }
      if (this.disposed) {
        return;
      }
      const prepared = await target.sessions.ensure({
        workspaceId: requestedWorkspace,
        fresh: prompt !== undefined,
      });
      if (this.disposed) {
        return;
      }
      if (
        prompt === undefined &&
        requestedSession !== undefined &&
        prepared.sessionId !== requestedSession
      ) {
        throw new Error('当前会话已切换，未更改新会话的专家配置。请重新选择。');
      }
      if (prompt !== undefined) {
        target.navigation?.compose({ text: prompt });
      }
      await target.control.call(`${this.owner}.${ref === null ? 'clear' : 'select'}`, {
        ...prepared,
        ...(ref ?? {}),
      });
      const sameScope =
        revision === this.generation ||
        (this.workspaceId === prepared.workspaceId && this.sessionId === prepared.sessionId);
      if (request !== this.selection || this.disposed || !sameScope) {
        return;
      }
      this.workspaceId = prepared.workspaceId;
      this.sessionId = prepared.sessionId;
      this.publish({ summoned: ref });
    });
    const settled = operation.finally(() => {
      this.pendingWrites -= 1;
    });
    this.writes = settled.catch(() => undefined);
    return settled;
  }

  readonly snapshot = (): SummonSnapshot => this.state;

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  setServices(next: UiServices): void {
    this.services = next;
  }

  setScope(workspace: string | undefined, session: string | null | undefined): void {
    const selectedSession = typeof session === 'string' && session !== '' ? session : undefined;
    if (this.workspaceId === workspace && this.sessionId === selectedSession) {
      return;
    }
    const changedWorkspace = this.workspaceId !== workspace;
    this.workspaceId = workspace;
    this.sessionId = selectedSession;
    this.generation += 1;
    this.publish({ summoned: null, ...(changedWorkspace ? { cards: [] } : {}) });
  }

  readonly select = async (ref: SummonRef, prompt?: string): Promise<void> => {
    if (ref.kind !== this.kind) {
      throw new Error('所选项目不属于当前插件。请重新选择。');
    }
    await this.writeSelection(ref, prompt);
  };

  readonly clear = (): Promise<void> => this.writeSelection(null);

  readonly remove = async (ref: SummonRef): Promise<boolean> => {
    if (ref.kind !== this.kind) {
      throw new Error('无法删除其他插件的项目。');
    }
    await this.call('remove', { workspaceId: this.workspaceId, ...ref });
    await this.refreshCatalog();
    return true;
  };

  dispose(): void {
    this.disposed = true;
    this.generation += 1;
    this.selection += 1;
    this.listeners.clear();
  }
}

export function createSummonController(
  owner: string,
  kind: SummonKind,
  services: UiServices,
): SummonController {
  return new SummonController(owner, kind, services);
}
