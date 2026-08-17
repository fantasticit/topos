import type { DocStore } from '@topos/core';

import { acquireLock, releaseLock, type AcquireLockOptions } from './session-lock.js';

/**
 * 本进程握着的那些会话锁的**账本**。
 *
 * 从 `ToposHost` 里抽出来不只是为了让那份文件回到 500 行以下：取锁与还锁之间
 * 隔着一个必须成对维护的名册，而**账本与身份必须一起走**——`releaseLock` 只删
 * 自己那把靠的就是 `holder`，散在宿主各处时漏带一次，就退回"谁都能删谁的锁"。
 *
 * 这里只管账，不管会话表、不管工作区：撞上 `SESSION_LOCKED` 时照常往外抛，
 * 由调用方决定那是一次拒绝还是一次接管。
 */
export class HeldLocks {
  private readonly held = new Set<string>();

  constructor(
    private readonly docs: DocStore,
    private readonly pid: number,
    private readonly holder: string,
  ) {}

  /** 取一把并记账。`force` 表示用户显式点了接管，见 `AcquireLockOptions`。 */
  async acquire(sessionId: string, options: { force?: boolean } = {}): Promise<void> {
    const opts: AcquireLockOptions = { holder: this.holder, ...options };
    await acquireLock(this.docs, sessionId, this.pid, opts);
    this.held.add(sessionId);
  }

  /** 还一把并销账。不是自己那把时 `releaseLock` 会原样放着。 */
  async release(sessionId: string): Promise<void> {
    this.held.delete(sessionId);
    await releaseLock(this.docs, sessionId, this.holder);
  }

  /**
   * 收场时全部还回去。
   *
   * 一把还不动不许连累其余：盘满、目录被删、权限变了——这些都不该让剩下几把
   * 留在盘上，而那正是下一次启动要去接管、并留下一行噪音的东西。
   * 失败只记一行 stderr：进程正在退出，没有别的地方还能说话。
   */
  async releaseAll(): Promise<void> {
    for (const sessionId of [...this.held]) {
      try {
        await this.release(sessionId);
      } catch (error: unknown) {
        process.stderr.write(
          `[topos-host] 交还会话 ${sessionId} 的锁失败：${String(error)}。` +
            '下次启动会把它当作死锁接管。\n',
        );
      }
    }
  }
}
