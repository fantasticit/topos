import { randomUUID } from 'node:crypto';
import { HostError } from './errors.js';

const LIFETIME_MS = 10 * 60_000;
const MAX_SNAPSHOTS = 20;

/** 有界内存快照；连接退出即失效，不落第二份事实账本。 */
export class LocalSnapshots<T> {
  private readonly values = new Map<string, { at: number; owner: object; value: T }>();
  private readonly bound = new WeakSet<AbortSignal>();
  constructor(private readonly now: () => number = Date.now) {}

  put(owner: object, value: T): string {
    if (owner instanceof AbortSignal) {
      owner.throwIfAborted();
      if (!this.bound.has(owner)) {
        this.bound.add(owner);
        owner.addEventListener('abort', () => this.close(owner), { once: true });
      }
    }
    for (const [key, entry] of this.values) {
      if (this.now() - entry.at >= LIFETIME_MS) {
        this.values.delete(key);
      }
    }
    if (this.values.size >= MAX_SNAPSHOTS) {
      this.values.delete(this.values.keys().next().value as string);
    }
    const id = randomUUID();
    this.values.set(id, { owner, at: this.now(), value });
    return id;
  }

  get(owner: object, id: string): T {
    const entry = this.values.get(id);
    if (entry === undefined || entry.owner !== owner || this.now() - entry.at >= LIFETIME_MS) {
      throw new HostError(
        'SNAPSHOT_UNAVAILABLE',
        '预览已失效，无法继续此操作。请重新读取并核对后重试。',
      );
    }
    return entry.value;
  }

  discard(owner: object, id: string): void {
    if (this.values.get(id)?.owner === owner) {
      this.values.delete(id);
    }
  }

  close(owner: object): void {
    for (const [key, value] of this.values) {
      if (value.owner === owner) {
        this.values.delete(key);
      }
    }
  }
}
