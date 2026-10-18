/**
 * **跑命令这件事，这台机器上到底行不行**（`topos-windows-runnable` D-W5）。
 *
 * ## 为什么要在会话开始前判，而不是等模型去调
 *
 * 兜底若发生在「模型第一次调命令工具」那一刻，代价是 `sandbox-unavailable` /
 * `launch-failed` → 分类 `never-ran` → **终止整轮**。用户看见的是"话还没说完就停了"，
 * 而他手上其实还有读写文件、按名字与按内容查找以及各插件工具一整套能用的东西。
 *
 * 部署方起进程时就知道这台机器缺什么。**知道却等着撞**，换来的只是一次更贵的失败时机。
 *
 * ## 这不是 fail-open
 *
 * `topos-sandbox` D7 禁止的是「沙箱不可用却照样不受限地执行」。不提供这个工具与之
 * 相反——它连执行的机会都不给。以不受限方式跑命令仍然只能由用户显式选择完全访问模式。
 *
 * ## 判定在这里，措辞在宿主
 *
 * 这个函数只回答「行不行、卡在哪一条」。**该说什么话是部署方的知识**：命令行要说的是
 * 「配这个环境变量」，桌面要说的是「安装包本该带上它」。两边共用判定、各说各的话——
 * 判定各写一份的下场是同一台机器上两个客户端给出不同结论，而那种分叉不会有人发现。
 */

/** 命令能力被什么卡住了。 */
export type CommandBlocker = 'sandbox' | 'shell';

export interface CommandCapabilityInput {
  /** 本机沙箱接缝能不能包出一条受限命令行。 */
  readonly sandboxUsable: boolean;
  /** 壳解析到了没有（`resolveAgentShell().found`）。 */
  readonly shellFound: boolean;
  /**
   * 本次模式要不要经沙箱接缝。缺省要。
   *
   * `danger-full-access` 的消费者根本不调这条接缝（`topos-sandbox` D2），
   * 因此沙箱不可用不构成拦阻——那条绕过是调用方的显式分支，不是这里的降级。
   */
  readonly confinable?: boolean | undefined;
}

export interface CommandCapability {
  /** 是否装命令工具。 */
  readonly enabled: boolean;
  /**
   * 卡住它的前提，**按固定顺序**（沙箱在前、壳在后）。
   *
   * 是数组而不是单个值：两个都缺时两个都要说。只说一件，用户配完那一件，
   * 症状一模一样——而那正是这次改动要消灭的那类"配了半天没反应"。
   */
  readonly blocked: readonly CommandBlocker[];
}

export function commandCapabilityOf(input: CommandCapabilityInput): CommandCapability {
  const needsSandbox = input.confinable !== false;
  const blocked: CommandBlocker[] = [
    ...(needsSandbox && !input.sandboxUsable ? (['sandbox'] as const) : []),
    ...(input.shellFound ? [] : (['shell'] as const)),
  ];
  return { enabled: blocked.length === 0, blocked };
}
