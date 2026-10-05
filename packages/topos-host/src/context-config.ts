import {
  ASSUMED_CONTEXT_WINDOW,
  CONTEXT_CONFIG_KEY,
  type ContextConfig,
} from '@topos/plugin-context';

export { ASSUMED_CONTEXT_WINDOW };

import { autoCompactEnabled, readDesktopConfig } from './desktop-config.js';
import type { ToposHost } from './host.js';

/**
 * 窗口不知道时的**保守假定值**（token）。
 *
 * ## 为什么必须有这么一个数
 *
 * 从前没填窗口就整块不装。规矩本身没错（见下），但它推出来的默认是错的：**绝大多数
 * 用户只填端点、密钥、模型名**——界面上那一格是空的，命令行那边压根没有它。于是
 * 绝大多数装机上这一整块从来没跑过：没有压缩、没有提醒、没有任何信号，长会话一路
 * 撞到端点拒收为止。用户实测报的「core 里面的 context 没有被接入」，根子就是这一条。
 * 「开箱即用」在这里的含义很具体：不配任何东西也得说得出一句"快满了"。
 *
 * ## 为什么从 128K 抬到 1M
 *
 * **这一栏原来的论证是「猜低比猜高安全」，那条判据在今天不成立了**，理由不是它算错，
 * 是它默认的那个世界变了：当时 128K 取的是「托管兼容端点的下界」，而现在主流一档
 * 已经是 200K–1M（本仓自己的开发就跑在 1M 上）。
 *
 * 一个 128K 的假定值放在一台 1M 的模型上，**提醒会在真实用量走到 13% 时就响**。
 * 而"提醒来得早"的代价并不像原来写的那样只是"早一点"——**一条在 13% 就响、且每次
 * 都响的提醒，会把用户训练成无视它**，那比没有提醒更彻底地毁掉这块功能：真正快满的
 * 那一次，他也不会看。
 *
 * ## 猜高的代价，如实写在这里
 *
 * 端点真的只有 128K（DeepSeek、Qwen 一档）或几千（Ollama 的 `num_ctx` 缺省）时，
 * **这条提醒会来得太晚或根本不来**——退回这块功能存在之前的状态：一路撞到端点拒收。
 * 这是一次明知的取舍，不是疏漏。
 *
 * 它之所以可接受，是因为**这个数永远不驱动压缩**（见下面 `mode` 那一行：`assumed`
 * 一档恒 `notify`）。猜高只会少一条警告，不会让任何人的真实对话被照着一个假数折叠。
 * 两种错的方向在这一点上不对称，而不对称的那一侧决定了该往哪边猜。
 *
 * **正解始终是把窗口填进模型档案**（设置 → 模型 → 上下文窗口），填了就走
 * `limitSource: 'configured'`，这个数一次都不会被用到。
 */
/**
 * 上下文管理装不装、怎么装。**现在总是装**，分岔在上限是谁给的。
 *
 * ## 上限只有一个可靠来源，但"没有可靠来源"不等于"什么都不做"
 *
 * 不内置「模型名 → 上限」表这条裁决没有变，它守的东西是真的：那种表换模型时会静默
 * 过期，而过期的上限比没有上限更危险——照着一个早就不对的数去压缩，压掉的是真内容。
 * 兼容端点也不告知窗口大小。
 *
 * 变的是从这条裁决推出来的默认。**危险的从来不是"猜"，是"把猜的当事实用"**，
 * 而那件事有两个面，这里逐个堵：
 *
 *  1. **猜出来的数只驱动提醒，绝不驱动压缩**（`mode: 'notify'`，且这一档压过
 *     用户在设置里那个开关）。提醒读错上限的代价是一条早来或晚来的警告；压缩读错
 *     上限的代价是用户的真实对话被不可逆地折叠。两者不对称到不需要犹豫。
 *  2. **那个数自己说得出自己是猜的**（`limitSource: 'assumed'`）。插件据它在提醒
 *     旁边补一条留痕（`topos.context.limit-assumed`）。一个不带出处的具体数字比
 *     没有数字更坏：它自带可信度，而用户会拿它做减法算余量。
 *
 * ## 非正整数按"没填"处理，而不是照单全收
 *
 * `config.json` 是用户手改得到的（还与命令行共用同一份）。插件那边对非正整数是
 * **装配期 `RangeError`**：不挡在这里，一个手滑的 `0` 会让此后每一次运行都以一条
 * 与上下文毫不相干的异常终止，而界面上只看到"运行失败"。
 *
 * ## 知道上限时 `mode` 的缺省是 `auto`：**上限知道了就压**
 *
 * 这一档从前藏在环境变量 `TOPOS_CONTEXT_AUTO_COMPACT` 后面，而且**不拨即关**。
 * 桌面客户端的用户不会去设环境变量，于是它等于永远关着：压力一直在检测、检测到了
 * 却什么都不做，撞上限就是撞上限——功能看着有，其实没有。
 *
 * 当初把它默认关掉的顾虑是真的（压缩**改写模型看到的历史**），但那条顾虑的解法不是
 * "藏在一个谁都不会配的变量后面"。它由两件事扛：压缩发生时转录里有一条
 * `topos.context.compacted` 说得出来，以及桌面配置里那一格随时关得掉
 * （`desktop.remember-auto-compact`）。
 */
export function contextConfigOf(
  host: ToposHost,
  profile: unknown,
): Readonly<Record<string, ContextConfig>> {
  const declared =
    typeof profile === 'object' && profile !== null
      ? (profile as { readonly contextWindow?: unknown }).contextWindow
      : undefined;
  const known = typeof declared === 'number' && Number.isInteger(declared) && declared > 0;
  return {
    [CONTEXT_CONFIG_KEY]: {
      limitTokens: known ? (declared as number) : ASSUMED_CONTEXT_WINDOW,
      limitSource: known ? 'configured' : 'assumed',
      mode: known && autoCompactEnabled(readDesktopConfig(host.process.home)) ? 'auto' : 'notify',
      lifecycleId: host.lifecycleId,
    },
  };
}
