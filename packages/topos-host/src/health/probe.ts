/**
 * 健康判据在**桌面宿主这一侧**的两件事：给读方接上本包的 pid 判据，再把结论翻成
 * 「定时任务」那一侧的 `AutomationSchedulerProbe`。
 *
 * ## 读判本身已经下沉 `@topos/core/health`
 *
 * 读一次盘、判一次（`readHealth`）与三档判定（`evaluateHealth`）两个组合根都要
 * ——命令行的 `topos daemon status` 要答"跑没跑、健不健康"，走的是同一份。留在这里
 * 的后果是命令行长出第二份读法，而那正是 `topos-automation` design §2.5 点名的
 * 招牌病（"两套互不知情、契约只有一侧"）。论证见 `topos-plugin-automation` design §4。
 *
 * ## 留在这里的是**两个组合根各自不同**的那两件
 *
 *  1. **pid 判据**——core 的 `readHealth` 把它列成必填参数，刻意不自带缺省：本仓有
 *     两条方向相反、各自都对的版本（`process-alive.ts` 把 `EPERM` 判成活着、
 *     `daemon-endpoint.ts` 判成陈旧），core 挑一条就是替调用方选边。本包选的是前者，
 *     在这里明写一次。
 *  2. **翻成四档**——`AutomationSchedulerStatus` 比健康判定多一个 `unavailable`
 *     （"本进程压根没有后台服务这东西"），那是「定时任务」专有的一层，core 不认识
 *     这个词，也不该认识。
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
import {
  readHealth as readHealthWith,
  type HealthVerdict,
  type ReadHealthOptions,
} from '@topos/core/health';

import {
  SCHEDULER_SILENT,
  type AutomationSchedulerProbe,
  type AutomationSchedulerStatus,
} from '@topos/plugin-automation/node';

import { isProcessAlive } from '../process-alive.js';

/**
 * 本包这一侧的入参：`isProcessAlive` 可省，省掉就是**本包那一份**。
 *
 * 收窄成可选而不是原样透传，是为了让 `main.ts` 与 `diagnostics/bundle.ts` 那两个
 * 调用点保持"只给路径与墙钟"——它们不该、也不必在每一处重复声明本包用哪条 pid 判据。
 */
export type HostReadHealthOptions = Omit<ReadHealthOptions, 'isProcessAlive'> & {
  readonly isProcessAlive?: ((pid: number) => boolean) | undefined;
};

/**
 * 读一次盘、判一次。**永不抛**（core 那一份的契约，这里只是把 pid 判据接上）。
 *
 * 读盘出岔子（权限、IO 错误）落在 `unreadable`，也就是 `unhealthy`——**不许落成
 * `absent`**：读不动一个存在的文件与那个文件不存在是两件事，后者的意思是"它没在跑"，
 * 而这句话在一台盘出问题的机器上是编出来的。
 */
export function readHealth(options: HostReadHealthOptions): HealthVerdict {
  return readHealthWith({ ...options, isProcessAlive: options.isProcessAlive ?? isProcessAlive });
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
