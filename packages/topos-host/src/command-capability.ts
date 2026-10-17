/**
 * **跑命令这件事，这台机器上到底行不行**（`topos-windows-runnable` D-W5）。
 *
 * ## 为什么要在会话开始前判，而不是等模型去调
 *
 * 今天的兜底全部发生在「模型第一次调 `Bash`」那一刻，而那一刻的代价是
 * `sandbox-unavailable` / `launch-failed` → 分类 `never-ran` → **终止整轮**。
 * 用户看见的是"话还没说完就停了"，而他手上其实还有读写文件、按名字与按内容查找、
 * 各插件工具一整套能用的东西。
 *
 * 桌面宿主就是部署方，它起 sidecar 时就知道这台机器缺什么。**知道却等着撞**，
 * 换来的只是一次更贵的失败时机。
 *
 * ## 这不是 fail-open
 *
 * `topos-sandbox` D7 禁止的是「沙箱不可用却照样不受限地执行」。不提供这个工具
 * 与之相反——它连执行的机会都不给。以不受限方式跑命令仍然只能由用户**显式选择**
 * 完全访问模式：桌面端那是输入框盾牌菜单里要点两次的一档（`ComposerPermission`），
 * 命令行那是一个要打出来的环境变量，两处都不是缺省，且每次运行都留痕。
 *
 * ## 两个前提要分开说
 *
 * 沙箱缺的是启动器，壳缺的是壳，补救完全不同。以前两者都表现为同一句
 * 「命令跑不了」且只提沙箱——用户照着配完启动器，症状一模一样。
 */
import {
  AGENT_SHELL_ENV,
  commandCapabilityOf as decideCommandCapability,
  type CommandCapabilityInput as Decision,
} from '@topos/core/deploy';

import { sandboxRemedyOf } from './sandbox-remedy.js';

export interface CommandCapabilityInput extends Decision {
  readonly platform: string;
}

export interface CommandCapability {
  /** 是否装 `Bash`。 */
  readonly enabled: boolean;
  /** 不装时告诉用户的那句话。装得上就没有。 */
  readonly notice?: string | undefined;
}

function shellRemedyOf(platform: string): string {
  if (platform === 'win32') {
    // 兜底候选是 `System32\WindowsPowerShell\v1.0\powershell.exe`，随系统出厂。
    // 走到这一档说明连它都不在——那不是「没装东西」，是这台机器本身不对劲。
    return (
      '本机未找到任何可用的命令解释器：连系统自带的 Windows PowerShell ' +
      '（System32\\WindowsPowerShell\\v1.0）也不存在，命令类工具因此无法装载。' +
      `如需指定其他解释器，请将环境变量 ${AGENT_SHELL_ENV} 设为该可执行文件的绝对路径。`
    );
  }
  return (
    '本机未找到可用的命令解释器（默认路径为 /bin/bash），命令类工具因此无法装载。' +
    `请将环境变量 ${AGENT_SHELL_ENV} 设为一个可执行文件的绝对路径。`
  );
}

/**
 * **判定引 core，措辞留在这里。** 两个宿主共用同一份判定，各说各的话——
 * 判定各写一份的下场是同一台机器上命令行与桌面给出不同结论。
 */
export function commandCapabilityOf(input: CommandCapabilityInput): CommandCapability {
  const decided = decideCommandCapability(input);
  if (decided.enabled) {
    return { enabled: true };
  }
  const said = decided.blocked.map((blocker) =>
    blocker === 'sandbox' ? sandboxRemedyOf(input.platform) : shellRemedyOf(input.platform),
  );
  return { enabled: false, notice: said.join('\n\n') };
}
