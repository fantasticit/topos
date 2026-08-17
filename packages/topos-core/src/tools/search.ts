/**
 * `Glob` / `Grep`：**独立的子进程接缝，不经沙箱化 shell**（design D5、tasks 5.6）。
 *
 * ## 为什么必须分开
 *
 * 这不是洁癖，是 P2 记录过的一起真实事故的形态：某启动器在较旧 ABI 上于每次执行前
 * 打印一行良性提示，若把该前缀与任意非零退出码合取判为启动失败，**搜索工具「无匹配」
 * 的退出码 1 就会被误报成沙箱不可用**。收紧分类器能防住这一起，防不住下一起——
 * 只要搜索还穿过那条通道，它的正常非零退出就永远暴露在误判之下。
 *
 * 所以这里做的是釜底抽薪：查找根本不调用沙箱接缝，也**不调用 `classifyExecution`**。
 * 退出码 1 就是「没找到」，退出码 ≥ 2 才是「查找失败」，与沙箱毫无关系。
 *
 * 代价要说清楚：查找因此**不受沙箱限制**。它可接受的前提是查找工具本身只读、
 * 且根被工作区边界判定钉死（与 `Read` 同一份实现）；一旦有人往这里加一个能写的
 * 查找参数，这条前提就作废了。
 */
import path from 'node:path';

import { CONFINED_LOCALE_ENV } from '../exec/locale.js';

import { guardWorkspacePath } from './guard.js';
import type { ProcessRunResult, ProcessRunner } from './ports.js';
import type { SearchEngine } from './search-fs.js';
import {
  fieldOf,
  stringField,
  toolFailure,
  type Tool,
  type ToolContext,
  type ToolInputSchema,
  type ToolResult,
} from './types.js';

/** POSIX 的约定：0 有命中，1 没命中，≥2 才是出错。**1 不是错误。** */
const NO_MATCH_EXIT_CODE = 1;

const DEFAULT_TIMEOUT_MS = 30_000;

export interface SearchCommandRequest {
  readonly pattern: string;
  /** 已过边界判定的绝对路径。 */
  readonly root: string;
}

/** 查找命令的构造。做成端口是为了让宿主换成 `rg` 一类的实现，而不必改工具逻辑。 */
export interface SearchCommands {
  glob(request: SearchCommandRequest): readonly string[];
  grep(request: SearchCommandRequest): readonly string[];
}

/**
 * POSIX 缺省实现。程序路径写死为绝对路径：到 `PATH` 里找它，等于把执行的是谁
 * 交给任何能改 `PATH` 的人。
 *
 * `find -path` 的 `*` 会跨越 `/`（它不带 `FNM_PATHNAME`），因此 `*.ts` 天然是
 * 「任意深度下的 .ts」，不必再拼 `**`。
 */
export const POSIX_SEARCH_COMMANDS: SearchCommands = Object.freeze({
  glob: ({ pattern, root }: SearchCommandRequest): readonly string[] => [
    '/usr/bin/find',
    root,
    '-type',
    'f',
    '-path',
    `${root}${path.sep}${pattern}`,
  ],
  // `-I` 跳过二进制文件：一坨乱码进上下文既没用又贵。`--` 之后才是模式，
  // 否则以 `-` 开头的模式会被当成选项。
  grep: ({ pattern, root }: SearchCommandRequest): readonly string[] => [
    '/usr/bin/grep',
    '-r',
    '-n',
    '-I',
    '--',
    pattern,
    root,
  ],
});

export interface SearchToolOptions {
  /** 子进程端口。**与 `Bash` 用的是同一个类型，但这条路径不穿沙箱。** */
  readonly runner: ProcessRunner;
  readonly commands?: SearchCommands | undefined;
  /**
   * 不起进程的查找实现（`topos-windows-runnable` D-W3）。Windows 上没有
   * `/usr/bin/find`，缺省命令那条路走不通，由组合根在该平台注入本项。
   *
   * 与 `commands` 同时给出时 **`commands` 优先**：显式配了外部查找程序
   * （宿主换 `rg` 就是这么换的）却被一个平台缺省悄悄顶掉，是最难查的那类故障。
   */
  readonly engine?: SearchEngine | undefined;
  readonly timeoutMs?: number | undefined;
  readonly env?: Readonly<Record<string, string>> | undefined;
  readonly maxOutputBytes?: number | undefined;
}

const SCHEMA_BASE = {
  path: { description: '查找根，工作区内的相对或绝对路径，缺省工作区根。', type: 'string' },
} as const;

const GLOB_SCHEMA: ToolInputSchema = {
  properties: {
    ...SCHEMA_BASE,
    pattern: { description: '文件名模式，如 `*.ts`。', type: 'string' },
  },
  required: ['pattern'],
  type: 'object',
};

const GREP_SCHEMA: ToolInputSchema = {
  properties: { ...SCHEMA_BASE, pattern: { description: '要查找的正则模式。', type: 'string' } },
  required: ['pattern'],
  type: 'object',
};

/**
 * 查找进程的环境。**固定语言环境**：查找不穿沙箱，没有谁替它注入 `LC_ALL=C`，
 * 而 `grep` 的诊断同样会被 locale 翻译（`topos-sandbox` D6.1 同理）。
 */
function searchEnv(base: Readonly<Record<string, string>> | undefined): Record<string, string> {
  return {
    ...base,
    ...Object.fromEntries(CONFINED_LOCALE_ENV.map(([name, value]) => [name, value])),
  };
}

/** 输出里的绝对路径一律改成相对工作区根：绝对路径又长又泄漏宿主的目录结构。 */
function relativize(stdout: string, workspaceRoot: string): string {
  const prefix = `${workspaceRoot}${path.sep}`;
  return stdout
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => (line.startsWith(prefix) ? line.slice(prefix.length) : line))
    .join('\n');
}

function failureOf(observed: ProcessRunResult): ToolResult | undefined {
  if (observed.spawnError !== undefined) {
    return toolFailure('search-failed', `查找进程未能启动：${observed.spawnError}`);
  }
  // 退出码 1 是「没找到」，不是失败；只有 ≥2（与被信号杀死）才是查找本身出了问题。
  if (observed.exitCode === null || observed.exitCode > NO_MATCH_EXIT_CODE) {
    return toolFailure(
      'search-failed',
      `查找失败（退出码 ${observed.exitCode ?? 'null'}）：${observed.stderr.trim()}`,
    );
  }
  return undefined;
}

function createSearchTool(
  name: 'Glob' | 'Grep',
  description: string,
  schema: ToolInputSchema,
  kind: 'glob' | 'grep',
  options: SearchToolOptions,
): Tool {
  const env = searchEnv(options.env);
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  // 显式命令优先；两者都没有才落到 POSIX 缺省那条 spawn 路径。
  const engine = options.commands === undefined ? options.engine : undefined;
  const build = (options.commands ?? POSIX_SEARCH_COMMANDS)[kind];

  return {
    description,
    inputSchema: schema,
    name,
    async execute(input: unknown, context: ToolContext): Promise<ToolResult> {
      const pattern = stringField(input, 'pattern');
      if (pattern === undefined || pattern === '') {
        return toolFailure('invalid-input', 'pattern 必须是非空字符串。');
      }
      const requested = fieldOf(input, 'path');
      const guarded = guardWorkspacePath(context, requested ?? context.policy.workspaceRoot);
      if (guarded.kind === 'rejected') {
        return guarded.result;
      }

      const request = { pattern, root: guarded.path };
      const limits = {
        ...(options.maxOutputBytes === undefined ? {} : { maxOutputBytes: options.maxOutputBytes }),
        timeoutMs,
      };
      const observed =
        engine === undefined
          ? await options.runner.run({
              argv: build(request),
              cwd: context.policy.workspaceRoot,
              env,
              ...limits,
            })
          : await engine[kind](request, limits);
      const failure = failureOf(observed);
      if (failure !== undefined) {
        return failure;
      }

      const body = relativize(observed.stdout, context.policy.workspaceRoot);
      if (body === '') {
        return { ok: true, output: `无匹配：${pattern}` };
      }
      // 命中列表原样返回，截断交给 `tools.post-execute` 上的溢出策略。
      return { ok: true, output: body };
    },
  };
}

export function createGlobTool(options: SearchToolOptions): Tool {
  return createSearchTool('Glob', '按文件名模式列出工作区内的文件。', GLOB_SCHEMA, 'glob', options);
}

export function createGrepTool(options: SearchToolOptions): Tool {
  return createSearchTool(
    'Grep',
    '在工作区内按正则查找文件内容，返回命中的文件与行号。',
    GREP_SCHEMA,
    'grep',
    options,
  );
}
