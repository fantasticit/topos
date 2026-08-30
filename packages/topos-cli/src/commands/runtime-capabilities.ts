/** 组合根读取命令执行与沙箱事实；插件策略由各自运行贡献提供。 */

import { isSandboxError } from '@topos/core';
import type { AgentConfig, AgentEventSink, InputResponder, RunContext } from '@topos/core';
import {
  buildAgentProcessEnv,
  commandCapabilityOf,
  resolveAgentShell,
  type CommandBlocker,
} from '@topos/core/deploy';
import { WINDOWS_CONFINE_ENV } from '@topos/core/protocol';

import { ENV_KEYS } from './config.js';
import type { TurnRunOptions } from './runtime-options.js';
import { pluginWiringOf } from './runtime-plugin-wiring.js';

/** 读取通用环境事实并合并已经归属的工具与提示词贡献。 */
export async function capabilitiesOf(
  run: RunContext,
  options: TurnRunOptions,
  _ask: InputResponder,
  emit: AgentEventSink,
): Promise<Partial<AgentConfig>> {
  const env = options.env ?? {};
  /*
   * **壳由宿主解析**（`topos-windows-runnable` D-W1），一次算好给下面两处用。
   *
   * 不传的后果在 Unix 上看不出来：`createBashTool` 的缺省 `/bin/bash` 就在那儿。
   * Windows 上那个文件不存在，第一次 Bash 调用即 `launch-failed` → `never-ran`
   * → 终止整轮。命令行与桌面必须用同一份解析，否则同一台机器上两个客户端对
   * 同一条命令的理解会分叉。
   */
  const shell = resolveAgentShell({ platform: process.platform, env });
  /*
   * **命令能力在会话开始前判**（`topos-windows-runnable` D-W5）。
   *
   * 桌面宿主早就接了这道门，命令行一直没接——于是同一台 Windows 上，桌面会说
   * 「去配这个」，命令行则是第一次调命令就 `never-ran` 终止整轮，且一句话都没有。
   * 独立评审点了这条：2.7 / 3.5 已经立了「两个宿主都接」的标准。
   *
   * **判定引 core，措辞在这里**：命令行要说的是「配这个环境变量」，与桌面那句
   * 「安装包本该带上它」不是同一句话。
   */
  const commands = commandCapabilityOf({
    sandboxUsable: sandboxUsableFor(run, options),
    shellFound: shell.found,
    confinable: options.sandboxMode !== 'danger-full-access',
  });
  if (!commands.enabled) {
    // **不装工具还不说话，等于把一次杀轮换成一次沉默。** 走与桌面同一个码
    // （`SANDBOX_REMEDY`），渲染层已经认得它。
    emit({
      type: 'notice',
      level: 'warn',
      code: 'SANDBOX_REMEDY',
      message: commandRemedyOf(commands.blocked, process.platform),
    });
  }
  return {
    ...pluginWiringOf(options.pluginTools ?? [], options.pluginPromptFlags ?? {}),
    shell: shell.argv,
    // 方言跟着解析出来的壳走（D-W1）：工具名必须和它实际讲的语言一致。
    shellDialect: shell.dialect,
    bashTool: commands.enabled,
    /*
     * **受限进程的环境表**（`topos-sandbox-consent` A7）：整份宿主环境**减去**名字
     * 像凭证的键与自家 `TOPOS_*` 前缀，我们算得出来的那几个键再覆盖上去。
     *
     * 此前是反过来的白名单，于是 `PATH` 要自己探回来、`PATHEXT` 一漏掉 Windows 上
     * 的 `npm` / `jest` 就按裸名解析不到。擦除式没有这个失败模式：默认全给，
     * 只减去说得清为什么要减的那些。**凭证仍然一个都不下发**（`topos-sandbox` D10）
     * ——命令行的唯一配置入口就是 `TOPOS_MODEL_API_KEY`，它真的躺在宿主环境里。
     */
    env: buildAgentProcessEnv({ platform: process.platform, env }),
  };
}

/**
 * 本机沙箱接缝能不能包出一条受限命令行。
 *
 * **只调 `confine`，不起任何进程**：它是纯函数，返回 argv 或抛错。只认
 * `SANDBOX_UNAVAILABLE` 这一种——`INVALID_WORKSPACE_ROOT`（工作区路径含引号）与
 * `INVALID_WRITABLE_ROOT`（本机没临时区）都是别的毛病，把它们读成"没有沙箱"
 * 会让用户拿到一句指向无关处的补救。
 */
function sandboxUsableFor(run: RunContext, options: TurnRunOptions): boolean {
  try {
    run.session.workspace.process.sandbox.confine(['topos-sandbox-probe'], {
      mode: 'read-only',
      workspaceRoot: run.session.workspace.scope.root,
    });
    return true;
  } catch (error) {
    void options;
    return !isSandboxError(error, 'SANDBOX_UNAVAILABLE');
  }
}

/**
 * **「此刻还能做什么」那一句。**
 *
 * 抽成常量是为了让用例守得住**它在不在**，而不是守它写的是哪几个字
 * （`rules/user-facing-copy.md` 末段：不许用断言文案来守措辞）。少了这一句，
 * 用户读到的是一句纯粹的坏消息，会以为整个运行时都用不了了——而实际上除命令之外
 * 一切照旧。
 */
export const COMMAND_STILL_AVAILABLE = '读写文件与检索不受影响。';

/**
 * 命令能力不可用时，命令行这一侧该说的话。**与桌面那句不同**，见调用点。
 *
 * 措辞按 `rules/user-facing-copy.md`：术语表里「本机没有」明令改成「尚未安装 /
 * 当前不可用」，「跑不了命令」是口语。这几个字此前是规则文件自己拿来举例的两个
 * CLI 反例之一——同一道闸桌面端早就改了，命令行没有。
 */
export function commandRemedyOf(blocked: readonly CommandBlocker[], platform: string): string {
  const said = blocked.map((blocker) => {
    if (blocker === 'shell') {
      return `找不到可用的命令解释器。请用 ${ENV_KEYS.shell} 指向一个可执行文件的**绝对路径**。`;
    }
    return platform === 'win32'
      ? `当前没有可用的沙箱：Windows 需要受限令牌启动器，其路径由 ${WINDOWS_CONFINE_ENV} 指定，` +
          `也可随包安装对应的可选依赖。在此之前无法执行命令，${COMMAND_STILL_AVAILABLE}`
      : `当前没有可用的沙箱后端，无法执行命令；运行 \`topos doctor\` 可查看各项探测的结论。${COMMAND_STILL_AVAILABLE}`;
  });
  return said.join('\n\n');
}
