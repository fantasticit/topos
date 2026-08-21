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

import { guardReadPath } from './guard.js';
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

/**
 * 模式里的 Unicode 转义 → 它指代的那个字符。**两条查找路径共用的归一，做在工具层。**
 *
 * 起因是一次实测：让它查中文，回来的是「unicode escape 有问题，跑不起来」。
 * 根因不在中文，在**方言**——模型写正则用的是 JavaScript / PCRE，而 POSIX `grep`
 * 的 BRE / ERE 里根本没有 Unicode 转义这种东西，反斜杠与 `u` 只是括号表达式里的
 * 两个普通字符。于是「任意汉字」的标准写法（用 `\u` 转义写出的 U+4E00–U+9FA5
 * 区间）在 POSIX 上退化成一个 **ASCII 字节类**：它命中纯英文行、命中不到中文，
 * **而且不报错**——比报错糟得多。换成 `\x{…}` 写法则直接以退出码 2
 * （`invalid character range`）失败，那正是用户看到的那条「跑不起来」。
 *
 * 归一放在工具层而不是各自的实现里，是因为「Grep 的模式是什么方言」是**一句话**：
 * 分别写在 argv 构造与 `search-fs.ts` 里，两边必然漂移，而漂移的表现正是这次的
 * 现象——同一个模式在 Windows 上对、在 macOS 上错。
 *
 * **只解码非 ASCII 码点（≥ U+0080）**，这条界限是必需的：U+002E 解出来是元字符
 * `.`，解码等于把「字面的点」改写成「任意字符」；而 POSIX 的括号表达式根本不认
 * 反斜杠转义，想再转义回去也没处转。非 ASCII 码点在任何一种正则方言里都不是元字符，
 * 因此解码它只还原字符、不改变结构。代价是**全 ASCII 码点的转义**（U+0000–U+007F）
 * 在 POSIX 上仍然找不到东西，而在 JavaScript 那条路上能——已知，不藏着，
 * 见 `search-fs.ts` 顶部的差异清单。
 */
const UNICODE_ESCAPE =
  /\\\\|\\u\{([0-9a-fA-F]{1,6})\}|\\u([0-9a-fA-F]{4})|\\x\{([0-9a-fA-F]{1,6})\}/g;

const MAX_ASCII_CODE_POINT = 0x7f;
const MAX_CODE_POINT = 0x10ffff;
const HEX = 16;

function decodeUnicodeEscapes(pattern: string): string {
  return pattern.replace(
    UNICODE_ESCAPE,
    (whole: string, braced?: string, plain?: string, hex?: string): string => {
      // `\\` 整个原样带过：转义过的反斜杠后面跟着的 `u4e2d` 是字面量，不是转义。
      const digits = braced ?? plain ?? hex;
      if (digits === undefined) {
        return whole;
      }
      const code = Number.parseInt(digits, HEX);
      return code > MAX_ASCII_CODE_POINT && code <= MAX_CODE_POINT
        ? String.fromCodePoint(code)
        : whole;
    },
  );
}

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
  //
  // `-E` 不是可选的加固：缺省的 BRE 里 `|`、`()`、`+`、`{n,m}` 全是字面量，
  // 而模型写的是 ERE/PCRE，另一条路径（`search-fs.ts`）用的是 JavaScript `RegExp`。
  // 不加它，`第一行|设计` 在 Windows 上有命中、在 Unix 上「无匹配」——
  // 一个**看起来像结论**的错误答案。
  grep: ({ pattern, root }: SearchCommandRequest): readonly string[] => [
    '/usr/bin/grep',
    '-r',
    '-n',
    '-I',
    '-E',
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
      const given = stringField(input, 'pattern');
      if (given === undefined || given === '') {
        return toolFailure('invalid-input', 'pattern 必须是非空字符串。');
      }
      // 归一在这里做，两条实现路径与宿主自带的实现都在它下游：
      // 「模式是什么方言」只能有一份答案。
      const pattern = decodeUnicodeEscapes(given);
      const requested = fieldOf(input, 'path');
      const guarded = guardReadPath(context, requested ?? context.policy.workspaceRoot);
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
