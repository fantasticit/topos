/**
 * **创建 Agent 时那张运行时表**，以及它下面那行说明。
 *
 * 从 `AgentDialogs.tsx` 分出来，是行数逼出来的（`max-lines`）；而分得开正说明它们
 * 是纯函数——同样的扫描结果与档案永远算出同一张表，"列表里有没有本机 Codex"
 * 这条性质因此断言得到，不必先渲染一个表单。
 */
import type { AgentProfile, AgentRuntime } from '../agent-profile.js';
import type { LocalAgentView } from './model.js';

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

function localLabelOf(item: LocalAgentView): string {
  return `本机 ${item.displayName} · ${item.version}`;
}

/**
 * 运行时那张表：**内置一条 + 本机扫到的每一个 + 已保存档案里出现过的每一个远程**。
 *
 * 远程仍然从既有档案里取，理由与本机不同：一个远程服务要先经「连接远程」那条流程
 * 探测并保存才存在，本仓没有第二处记着它的地址。本机则相反——命令行装没装在机器上，
 * 只有扫描说了算。
 *
 * **内置永远在第一位且永远在**：它不依赖任何外部条件，扫描失败或一个 CLI 都没有时，
 * 这张表也不该空到让人保存不了 Agent。
 */
export function runtimeChoicesOf(
  locals: readonly LocalAgentView[],
  profiles: readonly AgentProfile[],
): readonly RuntimeChoice[] {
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
  return [
    { key: 'topos', label: 'Topos 内置运行时', runtime: TOPOS_RUNTIME },
    ...locals.map((item) => ({
      key: runtimeKeyOf({ kind: 'local-cli', provider: item.provider, command: item.command }),
      label: localLabelOf(item),
      runtime: {
        kind: 'local-cli' as const,
        provider: item.provider,
        command: item.command,
        version: item.version,
      },
    })),
    ...remotes.values(),
  ];
}

/** 运行时那一行下面的说明。**空态与加载态各说各的**，不合并成一句「暂无」。 */
export function runtimeHintOf(runtime: AgentRuntime, scanning: boolean, found: number): string {
  if (runtime.kind === 'a2a') {
    return '任务通过 A2A 接口交给远程服务执行。';
  }
  if (runtime.kind === 'local-cli') {
    return '任务交给本机命令行执行，它带自己的工具与登录状态。';
  }
  if (scanning) {
    return '正在扫描本机命令行 Agent；内置运行时随时可用。';
  }
  return found === 0
    ? '未在本机发现 Claude Code、Codex 或 Gemini CLI。安装并登录后重新打开本页即可选择它们。'
    : '与主对话共用同一份工作区模型配置。';
}
