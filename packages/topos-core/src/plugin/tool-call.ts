import type { ProcessRunner, ProcessRunResult } from '../tools/ports.js';
import type { ToolResult } from '../tools/types.js';

import { pluginEntryArgv, type InstalledPlugin } from './host.js';

/**
 * 插件工具的调用契约：**一次调用一个进程**。
 *
 * 为什么不是常驻进程加请求应答：`ProcessRunner` 这个端口**没有 stdin**
 * （见 `tools/ports.ts` 的 `ProcessRunRequest`），而它是插件宿主唯一的起进程方式。
 * 硬要常驻就得先改端口，那会牵动沙箱与作业两条路径。一次一进程与现有端口严丝合缝，
 * 代价是每次多一次启动——而一次插件调用本来就是几百毫秒起步的事。
 *
 * 三句话就是全部契约，第三方二十行能实现：
 *
 *  1. 宿主起 `<entry> --topos-tool <名字>`，入参 JSON 放在 `TOPOS_TOOL_INPUT`；
 *  2. 插件往 stdout 写**一行** `{"ok":true,"output":"…"}` 或 `{"ok":false,"error":"…"}`；
 *  3. 不以 `{` 开头的行按日志放过。
 *
 * 入参走环境变量**不走 argv**：argv 在 `ps` 里看得见。
 */
export const TOOL_NAME_FLAG = '--topos-tool';
export const TOOL_INPUT_ENV = 'TOPOS_TOOL_INPUT';

export interface PluginToolCallOptions {
  readonly plugin: InstalledPlugin;
  readonly runner: ProcessRunner;
  /** 子进程的**完整**环境表。端口原样下发，不与宿主合并（`topos-sandbox` D10）。 */
  readonly env: Readonly<Record<string, string>>;
  readonly cwd: string;
  readonly timeoutMs: number;
  /**
   * **已经裹好限制的 argv**（沙箱在调用方那一侧裹）。不给就用插件入口本身。
   *
   * 裹不裹、怎么裹由**组合根**决定：接缝在它手里，而本模块连沙箱是什么都不该知道。
   * 协议的两个标志仍由这里追加在末尾——裹在外面的东西不认识它们，也不该认识。
   */
  readonly argv?: readonly string[] | undefined;
  readonly signal?: AbortSignal | undefined;
}

/**
 * 调一次插件工具。
 *
 * **失败一律走返回值**，不抛：工具失败模型能改道（换个入参、换条路），
 * 而异常会把整轮带走——那是一次插件出问题不该有的代价。
 */
export async function callPluginTool(
  options: PluginToolCallOptions,
  name: string,
  input: unknown,
): Promise<ToolResult> {
  const result = await options.runner.run({
    argv: [...(options.argv ?? pluginEntryArgv(options.plugin)), TOOL_NAME_FLAG, name],
    cwd: options.cwd,
    env: { ...options.env, [TOOL_INPUT_ENV]: JSON.stringify(input ?? {}) },
    timeoutMs: options.timeoutMs,
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  });
  return outcomeOf(result, options.plugin.manifest.id, name);
}

/** 一次执行的结局 → 工具结果。四种收场分开说，模型据此决定要不要换条路。 */
function outcomeOf(result: ProcessRunResult, pluginId: string, name: string): ToolResult {
  const where = `插件 ${pluginId} 的 ${name}`;
  if (result.spawnError !== undefined) {
    return { ok: false, code: 'launch-failed', output: `${where} 起不来：${result.spawnError}` };
  }
  if (result.timedOut) {
    return { ok: false, code: 'timeout', output: `${where} 超时了，进程已被收走。` };
  }
  const reply = replyOf(result.stdout);
  if (reply === undefined) {
    return {
      ok: false,
      code: 'command-failed',
      output:
        `${where} 没有吐出结果行（退出码 ${String(result.exitCode)}）。` +
        `它该往 stdout 写一行 {"ok":true,"output":"…"}。${
          result.stderr === '' ? '' : `stderr：${result.stderr.slice(0, 400)}`
        }`,
    };
  }
  if (!reply.ok) {
    return {
      ok: false,
      code: 'command-failed',
      output: `${where} 失败：${reply.error ?? '没说原因'}`,
    };
  }
  return { ok: true, output: reply.output ?? '' };
}

interface PluginReply {
  readonly ok: boolean;
  readonly output?: string | undefined;
  readonly error?: string | undefined;
}

/**
 * 从 stdout 里挑出结果行。
 *
 * **取最后一行**能解出来的：插件可能先打日志再给结果，也可能在结果之后还打一行收尾。
 * 不以 `{` 开头的一律跳过——那是它自己的话，不是协议。
 */
function replyOf(stdout: string): PluginReply | undefined {
  const lines = stdout.split('\n').map((line) => line.trim());
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index] ?? '';
    if (!line.startsWith('{')) {
      continue;
    }
    try {
      const parsed = JSON.parse(line) as PluginReply;
      if (typeof parsed.ok === 'boolean') {
        return parsed;
      }
    } catch {
      // 解不出来的就当日志：插件打印一段 JSON 日志是常态。
    }
  }
  return undefined;
}
