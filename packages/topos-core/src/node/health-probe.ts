/**
 * 健康判据的**读方**：从盘上读一次心跳、探一次 pid，得出结论。
 *
 * ## 这条路为什么"不经主循环"
 *
 * 它一个字都不问被判的那个进程：**读的是文件，探的是内核里的进程表**。后台服务卡到
 * 一个请求都答不出来的时候，这两样照样有答案——而任何"连上去问一句"的探测在那一刻
 * 恰好跟着卡住，于是最需要它说话的那一次它不说话。宿主 `listen.ts` 里"已 listening
 * 之后出错只写一行 stderr 就返回"是同一个道理的另一面：端口还在监听不等于服务还在服务。
 *
 * ## 三档不许并档
 *
 * `stopped` 的下一步是把它拉起来，`unhealthy` 的下一步是弄清它为什么不动。把后者
 * 报成前者，用户会照着一句错的指引反复重试——而单实例互斥会让每一次重试都失败。
 *
 * ## 它为什么住在 `src/node/` 而不是 `src/health/`
 *
 * 本包的结构约束只有一条与它相关：**直接碰文件系统的代码只许出现在 `src/store/local/`
 * 与 `src/node/`**（`.eslintrc.cjs` 的 D4 与 `test/store/persistence-boundary.test.ts`
 * 两层落地）。判据本身（`health/record.ts` 的格式、`health/verdict.ts` 的三档）是纯的，
 * 住在 `src/health/`；只有"去盘上读那一份"这个动作落在适配层。`@topos/core/health`
 * 那个子入口把两半一起转出去，调用方看到的仍然是一件事。
 */
import { readFileSync } from 'node:fs';

import { parseHeartbeat } from '../health/record.js';
import { evaluateHealth, type HealthVerdict, type HeartbeatReading } from '../health/verdict.js';

export interface ReadHealthOptions {
  readonly path: string;
  /** 当下的墙钟。注入。 */
  readonly nowEpochMs: number;
  /**
   * pid 存活探测。**必填，本包不自带一份。**
   *
   * 这十行在本仓有两条**方向相反、各自都对**的版本：`@topos/host` 的
   * `process-alive.ts` 把 `EPERM` 判成**活着**（问的是"这个 pid 上还有进程吗"），
   * 而它的 `daemon-endpoint.ts` 判成**陈旧**（问的是"写下这份记录的还是它吗"）。
   * core 在这里挑一条当缺省，就是替调用方选边——而选错的那个方向恰好是最贵的那个
   * （"我以为它在跑"）。所以这里不给缺省值，让每个组合根把自己的那条明写出来。
   */
  readonly isProcessAlive: (pid: number) => boolean;
  /** 读一份心跳文本；文件不在返回 `undefined`。注入，缺省读盘。 */
  readonly read?: ((path: string) => string | undefined) | undefined;
}

function defaultRead(target: string): string | undefined {
  try {
    return readFileSync(target, 'utf8');
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return undefined;
    }
    throw error;
  }
}

/**
 * 读一次盘、判一次。**永不抛**。
 *
 * 读盘出岔子（权限、IO 错误）落在 `unreadable`，也就是 `unhealthy`——**不许落成
 * `absent`**：读不动一个存在的文件与那个文件不存在是两件事，后者的意思是"它没在跑"，
 * 而这句话在一台盘出问题的机器上是编出来的。
 */
export function readHealth(options: ReadHealthOptions): HealthVerdict {
  let reading: HeartbeatReading;
  try {
    const text = (options.read ?? defaultRead)(options.path);
    if (text === undefined) {
      reading = { kind: 'absent' };
    } else {
      const record = parseHeartbeat(text);
      reading = record === undefined ? { kind: 'unreadable' } : { kind: 'present', record };
    }
  } catch {
    reading = { kind: 'unreadable' };
  }
  return evaluateHealth({
    reading,
    nowEpochMs: options.nowEpochMs,
    isProcessAlive: options.isProcessAlive,
  });
}
