/**
 * **创建 Agent 时那张运行时表**，以及它下面那行说明。
 *
 * 从 `AgentDialogs.tsx` 分出来，是行数逼出来的（`max-lines`）；而分得开正说明它们
 * 是纯函数——同样的配置与档案永远算出同一张表，「表里有没有那个新路径」这条性质
 * 因此断言得到，不必先渲染一个表单。
 *
 * **本机那几项来自「Agent 运行时」那一档的配置**（`topos-agent-runtime` D3），
 * 由宿主经 `SurfaceContext.agentRuntimes` 递进来。从前它们是这一屏自己扫一遍本机扫出
 * 来的，于是用户在那一页配好的程序路径与模型，创建 Agent 时一个字都用不上。
 */
import type { AgentRuntimeOption } from '@topos/ui/surface.js';

import type { AgentProfile, AgentRuntime } from '../agent-profile.js';
/* 取的是**值**，所以引叶子那一份——`agent-profile.ts` 那条链通到 `node:path`。 */
import { LOCAL_AGENT_PROVIDERS, type LocalAgentProvider } from '../local-agent-providers.js';

export const TOPOS_RUNTIME: AgentRuntime = { kind: 'topos' };

export interface RuntimeChoice {
  readonly key: string;
  readonly label: string;
  readonly runtime: AgentRuntime;
  /**
   * 这个运行时在那一档上配的模型。**没配就没有这个键。**
   *
   * 它是创建 Agent 时模型那一格的缺省值：用户在运行时那一页已经答过一遍「这个运行时
   * 用哪个模型」，表单再问一遍是同一个问题问两次，而两个答案还会各自漂。
   */
  readonly model?: string | undefined;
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
 * **认不出的那一家不进表。**
 *
 * 递进来那一格的 `provider` 刻意是开放字符串（词表的主人是插件这一侧），一个比界面新
 * 的宿主送得来这里还不认识的一家。收下它的话，用户选得中、保存时才在
 * `parseAgentProfile` 里炸——而那时他已经把整张表填完了。
 */
function localProviderOf(provider: string): LocalAgentProvider | undefined {
  return (LOCAL_AGENT_PROVIDERS as readonly string[]).includes(provider)
    ? (provider as LocalAgentProvider)
    : undefined;
}

/**
 * 运行时那张表：**内置一条 + 那一档配着的每一个 + 已保存档案里出现过的每一个远程**。
 *
 * 远程仍从既有档案里取，理由与本机不同：一个远程服务要先经「接入远程」那条流程探测并
 * 保存才存在，本仓没有第二处记着它的地址。
 *
 * **内置永远在第一位且永远在**：它不依赖任何外部条件，宿主给不出那一格或一个运行时都
 * 没配时，这张表也不该空到让人保存不了 Agent。
 */
export function runtimeChoicesOf(
  runtimes: readonly AgentRuntimeOption[],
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
    ...runtimes.flatMap((option): readonly RuntimeChoice[] => {
      const provider = localProviderOf(option.provider);
      if (provider === undefined) {
        return [];
      }
      const runtime = { kind: 'local-cli' as const, provider, command: option.command };
      return [
        {
          key: runtimeKeyOf(runtime),
          label: `${option.name} · ${option.command}`,
          runtime,
          ...(option.model === undefined ? {} : { model: option.model }),
        },
      ];
    }),
    ...remotes.values(),
  ];
}

/**
 * 运行时那一行下面的说明。
 *
 * **一个都没配时必须指出去哪儿配**（`control/rules/user-facing-copy.md` 的判据：读完知不知道
 * 下一步该做什么）。只说一句「暂无」，用户读完仍然停在原地。
 */
export function runtimeHintOf(runtime: AgentRuntime, configured: number): string {
  if (runtime.kind === 'a2a') {
    return '任务通过 A2A 接口交给远程服务执行。';
  }
  if (runtime.kind === 'local-cli') {
    return '任务交给这个运行时执行，它带自己的工具与登录状态。';
  }
  return configured === 0
    ? '还没有可用的 Agent 运行时。在「Agent 运行时」那一档配置程序路径后，这里就能选到它。'
    : '与主对话共用同一份工作区模型配置。';
}
