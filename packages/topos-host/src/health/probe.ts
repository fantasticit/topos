/**
 * 健康判据的**读方**：从盘上读一次心跳、探一次 pid，得出结论；再把结论接到
 * 「定时任务」那一侧的 `AutomationSchedulerProbe` 上。
 *
 * ## 这条路为什么"不经主循环"
 *
 * 它一个字都不问被判的那个进程：**读的是文件，探的是内核里的进程表**。后台服务卡到
 * 一个请求都答不出来的时候，这两样照样有答案——而任何"连上去问一句"的探测在那一刻
 * 恰好跟着卡住，于是最需要它说话的那一次它不说话。`listen.ts` 里"已 listening 之后
 * 出错只写一行 stderr 就返回"是同一个道理的另一面：端口还在监听不等于服务还在服务。
 *
 * ## 三档不许并档
 *
 * `stopped` 的下一步是把它拉起来，`unhealthy` 的下一步是弄清它为什么不动。把后者
 * 报成前者，用户会照着一句错的指引反复重试——而单实例互斥会让每一次重试都失败。
 */
import { readFileSync } from 'node:fs';

import {
  SCHEDULER_SILENT,
  type AutomationSchedulerProbe,
  type AutomationSchedulerStatus,
} from '../automation/wiring.js';

import { isProcessAlive } from '../process-alive.js';

import { parseHeartbeat } from './record.js';
import { evaluateHealth, type HealthVerdict, type HeartbeatReading } from './verdict.js';

export interface ReadHealthOptions {
  readonly path: string;
  /** 当下的墙钟。注入。 */
  readonly nowEpochMs: number;
  readonly isProcessAlive?: ((pid: number) => boolean) | undefined;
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
    isProcessAlive: options.isProcessAlive ?? isProcessAlive,
  });
}

/**
 * 读判抛错时的那一档。**`unhealthy` 而不是 `stopped`**：真相是不知道。
 *
 * 与 `wiring.ts` 的 `SCHEDULER_SILENT` 是同一件事的两层保险——那一层守的是探针本身
 * 抛错，这一层守的是探针内部抛错。两层都往 `unhealthy` 落，没有任何一条路通向 `running`。
 *
 * **因此那句话也只有一份**：这里读的就是那边那个常量，不再另抄一遍。抄过一遍的后果
 * 已经现形——前半句逐字相同、后半句分叉成了两种说法（详见 `SCHEDULER_SILENT` 上的
 * 注释）。「同一件事的两层保险」说的是判定分两层，不是说辞也该有两份。
 */
const PROBE_FAILED: AutomationSchedulerStatus = SCHEDULER_SILENT;

/**
 * 把一条健康判据接成「定时任务」那一侧的探针。
 *
 * **只做映射，不做判断**：三档同名同义原样过去，`detail` 一字不改地带过去——两处
 * 各写一份说辞的结果是它们迟早不一致，而用户会同时看到两句。
 *
 * 这个函数不产出 `unavailable`：那一档的意思是"本进程压根没有后台服务这东西"，
 * 由**没有装探针**推导出来（`resolveSchedulerStatus`）。装上了探针还答 `unavailable`
 * 会让那句推导变成一句假话。
 */
export function automationSchedulerProbeFrom(read: () => HealthVerdict): AutomationSchedulerProbe {
  return () => {
    let verdict: HealthVerdict;
    try {
      verdict = read();
    } catch {
      return PROBE_FAILED;
    }
    return { state: verdict.state, detail: verdict.detail };
  };
}
