export type BrowserAction =
  | { readonly kind: 'navigate'; readonly url: string }
  | { readonly kind: 'inspect' }
  | { readonly kind: 'click'; readonly selector: string }
  | { readonly kind: 'type'; readonly selector: string; readonly text: string };
export interface BrowserBackend {
  perform(
    action: BrowserAction,
    signal: AbortSignal,
    origins?: readonly string[],
  ): Promise<unknown>;
  close(): void;
  isConnected?(): boolean;
}
interface Grant {
  readonly origins: ReadonlySet<string>;
  readonly actions: ReadonlySet<string>;
  readonly expiresAt: number;
}

/** 授权只活在当前会话；取消先封口，再终止浏览器。 */
export class BrowserSession {
  private permission: Grant | undefined;
  private readonly abort = new AbortController();
  private queue: Promise<unknown> = Promise.resolve();
  private currentOrigin: string | undefined;
  constructor(
    private readonly backend: BrowserBackend,
    readonly workspaceId: string,
    readonly taskId: string,
  ) {}
  grant(
    taskId: string,
    origins: readonly string[],
    actions: readonly string[],
    expiresAt: number,
  ): void {
    this.assertTask(taskId);
    this.abort.signal.throwIfAborted();
    if (
      !Number.isFinite(expiresAt) ||
      origins.length === 0 ||
      origins.length > 20 ||
      actions.some((action) => !['navigate', 'inspect', 'click', 'type'].includes(action))
    ) {
      throw new Error('BROWSER_GRANT_INVALID');
    }
    this.permission = {
      origins: new Set(origins.map(originOf)),
      actions: new Set(actions),
      expiresAt: Math.min(expiresAt, Date.now() + 300_000),
    };
  }
  observe(url: string): void {
    try {
      this.currentOrigin = originOf(url);
    } catch {
      this.currentOrigin = undefined;
      this.permission = undefined;
      return;
    }
    if (!this.permission?.origins.has(this.currentOrigin)) {
      this.permission = undefined;
    }
  }
  execute(taskId: string, action: BrowserAction): Promise<unknown> {
    const execute = async () => {
      this.assertTask(taskId);
      this.abort.signal.throwIfAborted();
      if (this.backend.isConnected?.() === false) {
        this.cancel();
        throw new Error('BROWSER_DISCONNECTED');
      }
      this.assertGranted(action);
      const result = await this.backend.perform(action, this.abort.signal, [
        ...this.permission!.origins,
      ]);
      this.abort.signal.throwIfAborted();
      this.assertGranted(action);
      return result;
    };
    const next = this.queue.then(execute, execute);
    this.queue = next.catch(() => undefined);
    return next;
  }
  cancel(): void {
    if (this.abort.signal.aborted) {
      return;
    }
    this.permission = undefined;
    this.abort.abort();
    this.backend.close();
  }
  status() {
    const ready = !this.abort.signal.aborted && this.backend.isConnected?.() !== false;
    const activeState = ready ? 'ready' : 'disconnected';
    return {
      ready,
      state: this.abort.signal.aborted ? 'cancelled' : activeState,
      authorized: this.permission !== undefined && this.permission.expiresAt > Date.now(),
      origin: this.currentOrigin,
    };
  }
  private assertTask(taskId: string): void {
    if (taskId !== this.taskId) {
      throw new Error('BROWSER_SCOPE_MISMATCH');
    }
  }
  private assertGranted(action: BrowserAction): void {
    const grant = this.permission;
    if (grant === undefined || grant.expiresAt <= Date.now() || !grant.actions.has(action.kind)) {
      throw new Error('BROWSER_APPROVAL_REQUIRED');
    }
    const origin = action.kind === 'navigate' ? originOf(action.url) : this.currentOrigin;
    if (origin !== undefined && !grant.origins.has(origin)) {
      throw new Error('BROWSER_APPROVAL_REQUIRED');
    }
  }
}
export function originOf(value: string): string {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('BROWSER_URL_INVALID');
  }
  return url.origin;
}
