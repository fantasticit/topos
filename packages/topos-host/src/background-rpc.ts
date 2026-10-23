/**
 * **后台进程的控制面**：这条会话上有哪些长驻进程、停掉其中一条。
 *
 * ## 它补的是哪个洞
 *
 * 长驻进程此前是这个产品里**只有模型看得见**的东西。注册表挂在会话上
 * （`session-pools.ts`），而 `BackgroundPool` 刻意只有 `of / drop / dropAll`——宿主
 * 自己都没有一条只读的路把它交出去，界面上因此一个位置都没有。用户唯一能撞见它的
 * 场合，是模型碰巧调了一次 `BackgroundOutput`，而那张工具卡片上连命令都没有。
 *
 * 用户报的那句话是从模型自己的发言里摘出来的：「chromium 早就装好了，那个后台任务
 * 其实在空转，收掉它」。**一个空转的进程不该只有模型偶然发现。**
 *
 * ## 为什么是问答式的 RPC，不是推送
 *
 * 推送要在 `KNOWN_EVENT_TYPES` 里加一档并抬协议次版本，而**进程落终态这件事发生在
 * 任何一次运行之外**——那一刻多半没有活着的运行。要在那时发帧，只能借一个已经
 * `dropJournal` 掉的 journal，而那正是本仓已证实的泄漏形态（成员超时那条痕因此走
 * stderr 不走帧，原委写在 `session-pools.ts` 的 `onTimeout` 上）。
 *
 * 代价如实写：界面看到的是**上一次问到的那一份**，不是实时的。对一条开着好几小时的
 * 开发服务器来说，晚几秒知道它退了，比为它在协议上开一个只有一个消费者的事件便宜。
 *
 * ## 两条边界
 *
 *  1. **只读那条不许造池子。** 见 {@link BackgroundPool.peek} 上的注释：`of` 是"没有
 *     就新建"，拿它应付一条按秒来问的查询，等于每问一条没跑过后台进程的会话就留下
 *     一条永不回收的空记录。
 *  2. **本模块不认识进程，也不认识沙箱。** 它只是把注册表已经说得出的那几样
 *     （命令、状态、起始时刻、退出码、收场原因）原样交出去。命令**一个字都不改写**
 *     ——界面上用户要看的就是它。
 */
import { HostError } from './errors.js';
import type { ToposHost } from './host.js';
import { requiredString } from './json-rpc.js';

export const BACKGROUND_METHODS = ['session.background.list', 'session.background.kill'] as const;

/**
 * 交出去的一条。**与 `BackgroundSnapshot` 同形，但这里显式写出来**：线上的形状是
 * 本模块对客户端的承诺，跟着别人的类型走，等于哪天那边加一个字段这边就静默多送一样。
 *
 * **不含输出**。读输出是模型那条路的事（`BackgroundOutput` 的增量语义"读完即清空"），
 * 界面跟着读一次会把模型下一轮该看的那段抢走——两个消费者共用一个一次性游标，
 * 症状是模型的日志随机缺段，而没有任何一处说得出为什么。
 */
export interface BackgroundProcessRow {
  readonly id: string;
  /** 模型写的那条命令原文。**原样交出**。 */
  readonly command: string;
  readonly status: string;
  /** epoch 毫秒。 */
  readonly startedAt: number;
  readonly exitCode?: number | null;
  readonly reason?: string;
}

function rowsOf(host: ToposHost, sessionId: string): readonly BackgroundProcessRow[] {
  return (host.background.peek(sessionId)?.list() ?? []).map((entry) => ({
    id: entry.id,
    command: entry.command,
    status: entry.status,
    startedAt: entry.startedAt,
    ...(entry.exitCode === undefined ? {} : { exitCode: entry.exitCode }),
    ...(entry.reason === undefined ? {} : { reason: entry.reason }),
  }));
}

/**
 * 停不掉的那一档。**消息按三段式写**（`control/rules/user-facing-copy.md`）：出了什么事、
 * 为什么、下一步做什么。第三段指的是界面上真实存在的那个动作——那一节自己会刷新，
 * 所以叫用户再看一眼那一节，而不是指向一个不存在的入口。
 *
 * **它与「没有这条会话」是同一句话**，因为对用户来说确实是同一件事：这台机器上已经
 * 没有那个进程了。区分它们只对写代码的人有意义，而这条消息的读者不是他。
 */
function gone(): never {
  throw new HostError(
    'BACKGROUND_PROCESS_GONE',
    '未能停止这个后台进程：它已经不在当前任务的后台进程列表中，可能已经自行结束，或已经被停止。' +
      '「当前活动」面板中的「后台进程」一节会在下次刷新时去掉它，您无需再做任何操作。',
  );
}

export function handleBackground(
  host: ToposHost,
  method: string,
  params: Record<string, unknown>,
): { processes: readonly BackgroundProcessRow[] } | { process: BackgroundProcessRow } {
  const sessionId = requiredString(params, 'sessionId');
  if (method === 'session.background.list') {
    return { processes: rowsOf(host, sessionId) };
  }
  const processId = requiredString(params, 'processId');
  /*
   * **`peek` 而不是 `of`**：对一条从来没起过后台进程的会话，"停掉某一条"的正确答案
   * 是"没有那一条"，不是先给它建一份空池子再说没有。
   */
  const killed = host.background.peek(sessionId)?.kill(processId);
  if (killed === undefined) {
    gone();
  }
  /*
   * **已经收场的那一条不报错**：用户要的结果本来就已经成立。报错会让他以为自己
   * 没停成，然后再点一次——而再点一次仍然是同一句错。
   */
  return {
    process: {
      id: killed.id,
      command: killed.command,
      status: killed.status,
      startedAt: killed.startedAt,
      ...(killed.exitCode === undefined ? {} : { exitCode: killed.exitCode }),
      ...(killed.reason === undefined ? {} : { reason: killed.reason }),
    },
  };
}
