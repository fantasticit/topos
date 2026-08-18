import path from 'node:path';

import {
  callPluginTool,
  createPluginTools,
  pluginEntryArgv,
  pluginPolicyOf,
  type Tool,
} from '@topos/core';
import type { ProcessRunner, SandboxSeam } from '@topos/core';

import type { DiscoveredPlugin } from './plugins.js';

/** 一次插件调用最多跑多久。识别一张图要好几秒，但没有理由跑上一分钟。 */
const PLUGIN_TOOL_TIMEOUT_MS = 60_000;

/** 宿主自带的那个插件。**只有它拿得到模型凭据**，理由见 `pluginEnvFor`。 */
const BUNDLED_VISION_ID = '@topos/plugin-vision';

export interface PluginToolsContext {
  readonly runner: ProcessRunner;
  /** 子进程的工作目录：工作区根。插件按相对路径读文件，边界判定它自己也要做一次。 */
  readonly cwd: string;
  /** 基础环境表。**逐条给，不继承宿主**（`topos-sandbox` D10）。 */
  readonly env: Readonly<Record<string, string>>;
  readonly vision?:
    { readonly profile: { baseUrl: string; model: string }; readonly apiKey: string } | undefined;
  /**
   * 沙箱接缝：插件进程的**文件效果**按清单推出的策略限制。
   *
   * **不给即不跑**（`callThrough` 里 fail-closed）：三方代码不穿沙箱地跑，等于清单上
   * 那几个字是装饰，而用户点「启用」时以为自己批准的是那份声明。
   */
  readonly sandbox?: SandboxSeam | undefined;
  /**
   * 这次是在**没有限制**的情况下跑的。
   *
   * 本机没有沙箱后端时插件照跑（用户裁决：Windows 先放开），但每一次都要报一声——
   * 审计卡片在启用那一刻说过"本机拦不住"，那是一次性的；不逐次留痕的话，
   * macOS 上哪天 seatbelt 坏了就会**静默**降级成不受限，而没有任何地方看得出来。
   */
  readonly onUnconfined?: ((pluginId: string) => void) | undefined;
  readonly signal?: AbortSignal | undefined;
}

/**
 * 这台机器上**哪些声明真的拦得住**。
 *
 * 摆给用户看（审计卡片）而不是只写在文档里：他点「启用」是一次授权，而授权的前提是
 * 知道这份声明有多少是真的。拦不住却不说，他的同意就建立在一个假前提上。
 *
 * 出网**恒为拦不住**：`confineEgress` 全仓只有接口没有实现（CLAUDE.md 记着这笔账）。
 * 写死不是偷懒——有了后端再改这一行，比留一个"看情况"的判断诚实。
 */
export function enforcementOf(
  sandbox: SandboxSeam | undefined,
  workspaceRoot: string,
): {
  readonly files: 'enforced' | 'unavailable';
  readonly network: 'unenforceable';
} {
  return {
    files: canConfine(sandbox, workspaceRoot) ? 'enforced' : 'unavailable',
    network: 'unenforceable',
  };
}

/**
 * **真探一次**，不只看接缝在不在。
 *
 * Windows 上接缝是在的（`selectSandbox` 总给得出一个），只是 `confine` 到调用那一刻
 * 才抛「没有可用后端」。只看在不在的话，审计卡片会告诉用户"文件效果拦得住"——
 * 而那是假的，他据此点的头也就白点了。
 *
 * 探一次的代价只是一次纯函数调用：`confine` 只拼 argv，不起进程。
 */
function canConfine(sandbox: SandboxSeam | undefined, workspaceRoot: string): boolean {
  if (sandbox === undefined) {
    return false;
  }
  try {
    // 探针的路径与载荷都不重要： 只拼 argv，不起进程也不碰盘。
    sandbox.confine(['/bin/true'], { mode: 'read-only', workspaceRoot });
    return true;
  } catch {
    return false;
  }
}

/**
 * 启用的插件贡献的工具。
 *
 * **没启用就一个都不装**：用户没点头，模型的工具表里不该多出一条——那条路一旦被调用，
 * 就是一次他没同意的外部执行。
 */
export function pluginToolsOf(
  plugins: readonly DiscoveredPlugin[],
  context: PluginToolsContext,
): readonly Tool[] {
  return plugins
    .filter((one) => one.enabled && one.manifest !== undefined)
    .flatMap((one) =>
      createPluginTools({
        manifest: one.manifest!,
        call: (name, input) => callThrough(one, context, name, input),
      }),
    );
}

/**
 * 真的跑一次。**沙箱在这里裹上**，拿不到就不跑。
 *
 * fail-closed 与命令工具同一条规矩（`sandbox-unavailable` → 那次调用没有发生），
 * 理由也一样：三方代码不受限地跑，比它跑不了糟得多。
 */
async function callThrough(
  plugin: DiscoveredPlugin,
  context: PluginToolsContext,
  name: string,
  input: unknown,
): Promise<import('@topos/core').ToolResult> {
  const manifest = plugin.manifest!;
  const policy = pluginPolicyOf(manifest);
  const confine = context.sandbox;
  if (confine === undefined) {
    return {
      ok: false,
      code: 'sandbox-unavailable',
      /*
       * 与下面那条**措辞必须不同**：这条是"接缝根本没接上"（装配漏了），
       * 那条是"接缝在、但这台机器起不来"（没有可用后端）。合成一句话的话，
       * 两道守卫在变异检验里互相顶替，删掉任一条都杀不死（实测过）。
       */
      output: `插件 ${plugin.id} 没跑：沙箱接缝没有接上（装配层没给），三方代码不受限地跑不是可选项。`,
    };
  }
  const bare = pluginEntryArgv({ manifest, root: plugin.root } as never);
  let confined: readonly string[];
  try {
    confined = confine.confine(bare, { mode: policy.mode, workspaceRoot: context.cwd }).argv;
  } catch (error) {
    /*
     * **只放开「这台机器没有后端」这一种。**
     *
     * 参数非法一类（`INVALID_ARGV` / `INVALID_WORKSPACE_ROOT`）是我们自己传错了东西，
     * 照跑等于拿一个写错的策略去换"不设策略"——那是把一个 bug 升级成漏洞。
     */
    if (codeOf(error) !== 'SANDBOX_UNAVAILABLE') {
      return {
        ok: false,
        code: 'sandbox-unavailable',
        output: `插件 ${plugin.id} 没跑：沙箱起不来（${error instanceof Error ? error.message : String(error)}）。`,
      };
    }
    // 逐次留痕：不留的话，能不能限制这件事会随平台悄悄变化而没人知道。
    context.onUnconfined?.(plugin.id);
    confined = bare;
  }
  return callPluginTool(
    {
      plugin: { manifest, root: plugin.root, policy } as never,
      runner: context.runner,
      cwd: context.cwd,
      env: pluginEnvFor(plugin.id, context.env, context.vision),
      timeoutMs: PLUGIN_TOOL_TIMEOUT_MS,
      argv: confined,
      ...(context.signal === undefined ? {} : { signal: context.signal }),
    },
    name,
    input,
  );
}

/**
 * 这个插件跑起来时的环境表。
 *
 * **模型凭据只给自带的那个视觉插件**，而且只在用户真的指定了视觉模型时才给。
 * 第三方插件一律拿不到——把端点与密钥交出去等于把"以你的名义花钱、以你的名义外发"
 * 这件事默认同意了，而清单里那句 `network` 声明说的只是"我要出网"，不是"给我你的密钥"。
 *
 * 自带的那个是例外，理由是它**就是宿主的一部分**：用户在设置里指定视觉模型，
 * 指的正是"让它拿这个端点去看图"。
 */
export function pluginEnvFor(
  pluginId: string,
  base: Readonly<Record<string, string>>,
  vision: PluginToolsContext['vision'],
): Record<string, string> {
  if (pluginId !== BUNDLED_VISION_ID || vision === undefined) {
    return { ...base };
  }
  return {
    ...base,
    TOPOS_VISION_BASE_URL: vision.profile.baseUrl,
    TOPOS_VISION_MODEL: vision.profile.model,
    TOPOS_VISION_API_KEY: vision.apiKey,
  };
}

/** 插件入口的绝对路径。起进程时用。 */
export function pluginEntryPath(plugin: DiscoveredPlugin): string {
  return path.join(plugin.root, plugin.manifest?.entry ?? 'index.mjs');
}

/** 取沙箱错误的码。**认不出的一律当"不是不可用"**——放开只放开说得出名字的那一种。 */
function codeOf(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : undefined;
}
