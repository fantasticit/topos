/**
 * 持续会话的循环（design D1）。
 *
 * ```
 * 开会话（一次）
 *   循环：
 *     读一行输入
 *     → 是斜杠命令？本地处理，不进模型
 *     → 否则：开一次运行 → 跑 → 结束后释放该运行
 *   收会话
 * ```
 *
 * 两条纪律决定了本文件的形状：
 *
 *  1. **每一轮结束必须把该轮的东西释放掉。** 运行层持有中止信号与遥测；不释放，
 *     几十轮之后就是几十个悬着的监听器。释放动作写在 `finally` 里，因此"这一轮
 *     炸了"与"这一轮跑完了"走的是同一条收尾路径——异常路径恰恰是最容易漏掉释放的。
 *  2. **一轮的失败不结束整场对话。** 一次性模式里运行出错即进程收场，这里不是：
 *     会话与历史都还在，用户接着说下一句就是。把这条写成"炸了就 break"，
 *     一次网络抖动就会把整场对话丢掉。
 *
 * 界面接在这之上，且**没有改变本文件的形状**：循环只认「给我下一行」「把这个事件
 * 拿去画」「一轮开始了 / 结束了」这几个动作，常驻输入区、状态栏、静态区的跨轮归并
 * 一概是界面自己的事。不给界面时它退回纯文本打印器（与非交互模式共用同一个）。
 */
import { EXIT_CODES } from '../exit-codes.js';
import { driveRun, type InterruptSource, type RunReport } from '../commands/drive.js';
import { createPlainPrinter } from '../commands/plain.js';
import type { PromptAnswer, PromptView, ViewEvent } from '../render/types.js';
import type { UsageSettings } from '../render/usage.js';
import type { CliIo } from '../cli.js';

import {
  commandListing,
  composeSlashCommands,
  resolveInput,
  type SlashCompositionRequest,
  type SlashContext,
} from './commands.js';
import { createReplState } from './state.js';
import type { ReadLine, ReplSession } from './types.js';

export interface ReplLoopDeps {
  readonly io: CliIo;
  readonly readLine: ReadLine;
  readonly session: ReplSession;
  readonly ascii?: boolean | undefined;
  readonly maxTurns?: number | undefined;
  readonly now?: (() => number) | undefined;
  /** 清屏动作。缺省什么都不做——没有终端可清时，`/clear` 只剩那句说明。 */
  readonly clearScreen?: (() => void) | undefined;
  /**
   * 应答通道。**不给即没有通道**，一切审批以「不可用」收场——与一次性模式同一条
   * 规矩（见 `commands/drive.ts`）。界面接上按键之后由它传进来。
   */
  readonly onPrompt?: ((prompt: PromptView) => Promise<PromptAnswer>) | undefined;
  /**
   * 视图事件出口。**给了它就不再往标准输出打纯文本**：界面正占着这块屏幕，
   * 两者同时写，ink 的重绘会把打印出去的行擦掉一半。
   */
  readonly onEvent?: ((event: ViewEvent) => void) | undefined;
  /** 一轮开始 / 结束。界面据此把已完成的轮次整体移入静态区。 */
  readonly onTurnStart?: ((prompt: string) => void) | undefined;
  readonly onTurnEnd?: (() => void) | undefined;
  /** 中断源。**只在一轮运行期间被订阅**——空闲时按中断键是界面自己的事。 */
  readonly interrupt?: InterruptSource | undefined;
  /** 用量口径与窗口。**与状态栏同一份**，`/context` 用它算合计与比例。 */
  readonly settings?: UsageSettings | undefined;
  /**
   * 插件贡献的斜杠命令与已装技能名单。**不给即这一场只有内置那几条命令**。
   *
   * 之所以可缺省而不是必填：起一场对话不以"装过插件"为前提（`topos run` 在一个
   * 空 `TOPOS_HOME` 上也得跑得起来）。缺省的后果是明确的——清单里就是那几条，
   * 没有任何东西被悄悄丢掉。
   */
  readonly pluginCommands?: SlashCompositionRequest | undefined;
}

/** 一场没有插件的对话。写成常量是为了让"什么都不给"这件事在代码里有名字。 */
const NO_PLUGIN_COMMANDS: SlashCompositionRequest = { sources: [], skills: [] };

/** 起一轮：开运行、跑完、**无论如何都关掉这一轮的连接**。 */
async function runTurn(deps: ReplLoopDeps, runId: string, prompt: string): Promise<RunReport> {
  // 界面接上之后就由界面呈现，纯文本打印器只在没有界面时存在——两者同时写
  // 同一块屏幕，重绘会把打印出去的行擦掉一半。
  const printer =
    deps.onEvent === undefined ? createPlainPrinter(deps.io.out, deps.ascii ?? false) : undefined;
  const emit = deps.onEvent ?? ((event: ViewEvent): void => printer?.handle(event));
  const connection = await deps.session.beginTurn({
    runId,
    prompt,
    maxTurns: deps.maxTurns,
  });
  try {
    const report = await driveRun({
      eventPresentations: connection.eventPresentations,
      transport: connection.client,
      runId,
      ...(deps.now === undefined ? {} : { now: deps.now }),
      onEvent: emit,
      ...(deps.onPrompt === undefined ? {} : { onPrompt: deps.onPrompt }),
      ...(deps.interrupt === undefined ? {} : { interrupt: deps.interrupt }),
    });
    // 等服务端那边收尾：运行体的 `finally` 就在它里面，运行上下文在那里被释放。
    await connection.finished;
    return report;
  } finally {
    await connection.client.close();
  }
}

/**
 * 跑一整场对话。
 *
 * **退出码恒为 0**（正常收场）。这不是偷懒：一次性模式的退出码是对外契约——脚本
 * 靠码 3 与码 0 的区分判负——而"整场对话的退出码"是另一回事。把最后一轮的结局
 * 当成整场的结局，等于让一场十轮的对话由末轮的运气决定成败。
 */
export async function runReplLoop(deps: ReplLoopDeps): Promise<number> {
  const state = createReplState();
  const now = deps.now ?? Date.now;
  // 合一次，三处共用：分派、`/` 的清单、`/help` 的清单。三处各合一次的话，
  // 屏幕上列得出的命令与真的分派得动的命令会不是同一批。
  const composed = composeSlashCommands(deps.pluginCommands ?? NO_PLUGIN_COMMANDS);
  const context: SlashContext = {
    out: deps.io.out,
    session: deps.session,
    state,
    commands: composed.entries,
    clearScreen: deps.clearScreen ?? ((): void => undefined),
    ...(deps.settings === undefined ? {} : { settings: deps.settings }),
  };
  // 装不上的命令**开场就说**：理由由 core 写成三段式，宿主一个字都不改写。
  // 攒到用户敲那条命令时再说是来不及的——他根本不知道有过这么一条命令。
  for (const rejection of composed.rejected) {
    deps.io.out(rejection.reason);
  }
  // 开场白只在**没有界面**时打：界面自己有横幅，它说的就是这两句。
  // 两处都打的话，一进会话就先看见两条重复的信息，而其中一条还长得像对话内容。
  if (deps.onEvent === undefined) {
    deps.io.out(
      `会话 ${deps.session.sessionId} · 工作区 ${deps.session.workspaceId} · ` +
        `模型 ${deps.session.modelName}`,
    );
    deps.io.out('输入 /help 看命令，/exit 退出。');
  }

  let turn = 0;
  for (;;) {
    const line = await deps.readLine();
    if (line === undefined) {
      // 输入结束（EOF / 管道关闭）。**不是错误**，就是对话说完了。
      break;
    }
    const input = resolveInput(line, composed.entries);
    if (input.kind === 'plain' && input.text === '') {
      continue;
    }
    if (input.kind === 'listing') {
      for (const each of commandListing(composed.entries)) {
        deps.io.out(each);
      }
      continue;
    }
    if (input.kind === 'command') {
      if ((await input.command.run(input.args, context)) === 'exit') {
        break;
      }
      continue;
    }
    if (input.kind === 'insert') {
      // 命令行没有可被预填的输入区，**照实说**：假装填进去了，用户会等一个不会来的
      // 回显；替他发出去，则是替他按下了那条命令刻意没有按的回车。
      deps.io.out(
        '该命令生成的内容需要您确认后再发送，当前命令行界面不支持将内容填入输入区。' +
          '以下为生成的内容，您可以复制后编辑并发送：',
      );
      deps.io.out(input.text);
      continue;
    }
    if (input.kind === 'unregistered') {
      // **明示，不静默**：用户看得出它被当成了什么，才不会反复重试一句本该发出去的话。
      deps.io.out(`/${input.name} 不是命令，已当作普通输入发给模型（/help 看全部命令）。`);
    }
    turn += 1;
    // 用户那句话**立刻**进界面：等这一轮跑完再显示，人会以为回车没生效。
    deps.onTurnStart?.(input.text);
    try {
      const report = await runTurn(deps, `run-${now()}-${turn}`, input.text);
      state.record(report.summary);
    } catch (error: unknown) {
      // 一轮炸了不结束整场对话：会话与历史都还在，接着说下一句就是。
      deps.io.err(`这一轮没跑起来：${error instanceof Error ? error.message : String(error)}`);
    } finally {
      // **无论如何都要收这一轮**：异常路径上不收，界面会一直显示"运行中"，
      // 而那正是"卡死了"在人眼里的样子。
      deps.onTurnEnd?.();
    }
  }
  return EXIT_CODES.OK;
}
