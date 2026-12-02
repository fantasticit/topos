/**
 * **创建 Agent 时那张运行时表**，以及它下面那行说明。
 *
 * 分成纯函数：同样的档案永远算出同一张表，「表里有没有那个路径」这条性质因此断言得到，
 * 不必先渲染一个表单。
 *
 * **本机命令行运行方式已下线**：表里不再提供它，新建 Agent 选不到。已存档案里的
 * `local-cli` 仍解析得出来（`agent-profile.ts` 的 `runtimeOf`）；编辑器在表里找不到它时
 * 沿用档案上原有的运行方式（`AgentEditor.tsx`），不会悄悄改成别的。
 */
import type { AgentProfile, AgentRuntime } from '../agent-profile.js';

export const TOPOS_RUNTIME: AgentRuntime = { kind: 'topos' };

export interface RuntimeChoice {
  readonly key: string;
  readonly label: string;
  readonly runtime: AgentRuntime;
}

/**
 * 一个运行方式的**稳定键**。同一台机器上同一个命令只出现一次，远程按 Agent Card 去重。
 * 编辑既有 Agent 时用它把档案上的运行方式对回列表里那一项。
 */
export function runtimeKeyOf(runtime: AgentRuntime | undefined): string {
  if (runtime === undefined || runtime.kind === 'topos') {
    return 'topos';
  }
  return runtime.kind === 'a2a'
    ? `a2a:${runtime.agentCardUrl}`
    : `local:${runtime.provider}:${runtime.command}`;
}

/**
 * 运行时那张表：**内置一条 + 已保存档案里出现过的每一个远程**。
 *
 * **内置永远在第一位且永远在**：它不依赖任何外部条件，这张表不该空到让人保存不了 Agent。
 */
export function runtimeChoicesOf(profiles: readonly AgentProfile[]): readonly RuntimeChoice[] {
  const remotes = new Map<string, RuntimeChoice>();
  for (const profile of profiles) {
    if (profile.runtime.kind === 'a2a') {
      remotes.set(runtimeKeyOf(profile.runtime), {
        key: runtimeKeyOf(profile.runtime),
        label: `远程 · ${profile.displayName}`,
        runtime: profile.runtime,
      });
    }
  }
  return [{ key: 'topos', label: '内置运行时', runtime: TOPOS_RUNTIME }, ...remotes.values()];
}

/** 运行时那一行下面的说明。 */
export function runtimeHintOf(runtime: AgentRuntime): string {
  if (runtime.kind === 'a2a') {
    return '任务通过 A2A 接口交给远程服务执行。';
  }
  if (runtime.kind === 'local-cli') {
    return '任务交给这个运行时执行，它带自己的工具与登录状态。';
  }
  return '与主对话共用同一份工作区模型配置。';
}
