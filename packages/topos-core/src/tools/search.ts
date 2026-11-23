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
 * 代价要说清楚：查找因此**不受沙箱限制**——`exec.searchRunner` 不穿沙箱，宿主的
 * `createDesktopBoundary` 也不看这两个工具。也就是说**工具面是这条路上唯一的闸**，
 * 而它们在 `tools/registry.ts` 里是无条件装的（只有 `Bash` 受 `bashTool` 开关管）。
 * 于是这里有两道闸，缺一不可：
 *
 *  1. **查找根跟着沙箱模式走**（`guardConfinedReadPath`）。「读一律不设防」那条裁决
 *     讲的是具名单文件的读，对递归发现一个字都不成立。
 *  2. **命中行落在明文凭证文件上的，逐条剔除**。路径级的黑名单挡不住 `grep -r`：
 *     实测 `Grep {pattern:'sk-', path:<home>}` 曾把 `config.json` 的正文原样带回来，
 *     而同一个文件 `Read` 是拒的。第 1 道闸挡不住这一条——`TOPOS_HOME` 配在工作区
 *     里面时，凭证文件本来就在合法的查找范围之内。
 */
import path from 'node:path';

import { CONFINED_LOCALE_ENV } from '../exec/locale.js';

import { credentialPathsOf, guardConfinedReadPath } from './guard.js';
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
import { searchSecurity } from './security.js';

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
  readonly filenameGlob?: string | undefined;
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
  grep: ({ pattern, root, filenameGlob }: SearchCommandRequest): readonly string[] => [
    '/usr/bin/grep',
    '-r',
    '-n',
    '-I',
    '-E',
    ...(filenameGlob === undefined ? [] : [`--include=${filenameGlob}`]),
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

/*
 * **描述必须与闸说同一件事。** 这里此前写着「工作区内」，而实测 `read-only` 档下
 * `Grep {path:'/etc/passwd'}` 返回 `ok:true`——对模型撒谎在本仓是不可接受的，
 * 且这一种撒谎的代价很具体：模型据此以为自己够不到工作区外，于是不会去试；
 * 真需要时它又发现试得通，而两次它都无从判断哪一次是对的。
 *
 * 模式是**每次调用**才知道的，schema 是**构造期**固定的，因此这里写的是三档共同
 * 的事实（"工作区之外只有完全访问档下才查得到"），不是当前这一档的答案。
 */
const SCHEMA_BASE = {
  path: {
    description:
      '查找根：相对路径按工作区根解析，也接受绝对路径，缺省即工作区根。' +
      '工作区之外的根仅在完全访问模式下可查。',
    type: 'string',
  },
} as const;

const GLOB_SCHEMA: ToolInputSchema = {
  properties: {
    ...SCHEMA_BASE,
    pattern: {
      description:
        '路径模式，从查找根起整条匹配，`*` 可跨目录：`*.ts` 是任意深度的 .ts 文件，' +
        '找某个文件名写 `*name.ts`，不要写 `**/`。',
      type: 'string',
    },
  },
  required: ['pattern'],
  type: 'object',
};

const GREP_SCHEMA: ToolInputSchema = {
  properties: {
    path: {
      ...SCHEMA_BASE.path,
      description: `${SCHEMA_BASE.path.description} 文件名筛选请使用 glob。`,
    },
    pattern: { description: '要查找的正则模式。', type: 'string' },
    glob: {
      description: '可选文件名模式，通配符仅支持 *，例如 *.py。查找根下的任意目录均可匹配。',
      type: 'string',
    },
  },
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

interface SiftedOutput {
  readonly stdout: string;
  /** 真的被扣下了行的那几个凭证文件。空表即这次查找一个字节都没碰到它们。 */
  readonly withheld: readonly string[];
}

/**
 * 输出里**落在明文凭证文件上的行，逐条剔掉**。
 *
 * ## 为什么判在这一层
 *
 * 判在**根**那一层（"根之下含凭证文件就拒"）会把 `TOPOS_HOME` 配在工作区里面的
 * 那种布局整个打死：缺省的那次 `Grep`（根就是工作区根）当场被拒，而模型完全看不出
 * 为什么。范围不是罪名——扫到了不等于要交出去，交出去的只有命中行。
 *
 * ## 判据是「这一行提到了那个落点吗」，不是「这一行以它开头吗」
 *
 * 两条实现路径吐出来的都是 `<绝对路径>[:行号:正文]`（`grep -r -n` 与
 * `search-fs.ts` 的 `collectGrep` 一字不差），前缀判定对它们够用。用 `includes`
 * 是因为**命令是接缝**：宿主换 `rg` 就是换 `SearchCommands`，那边的列格式、
 * `--json` 之类都不长这样。任何一种**说得出命中落在哪个文件**的格式都会把这个
 * 绝对路径写在行里，因此 `includes` 在换实现之后仍然咬得住；代价是正文里恰好
 * 出现那条绝对路径的行会被误剔——那是**朝安全一侧**的误差，且不是静默的
 * （剔了就说，见 {@link withheldNotice}）。
 *
 * **咬不住的那一种要说清**：输出里根本不含落点路径的格式（`grep -h` 一类）过不了
 * 这一层。那不是这里能补的——不说清命中在哪个文件，`Grep` 对模型本来就没用。
 */
function siftCredentialHits(stdout: string, credentials: readonly string[]): SiftedOutput {
  if (credentials.length === 0) {
    return { stdout, withheld: [] };
  }
  const withheld = new Set<string>();
  const kept = stdout.split('\n').filter((line) => {
    const found = credentials.find((target) => line.includes(target));
    if (found === undefined) {
      return true;
    }
    withheld.add(found);
    return false;
  });
  return { stdout: kept.join('\n'), withheld: [...withheld] };
}

/**
 * 被扣下的那几行，**说给模型听**。
 *
 * 静默剔除是「对模型撒谎」的另一种写法：它会把剩下的结果当成全部，据此断定那些
 * 文件里没有匹配。而它一旦知道被扣的是凭证，就不会再换个模式去试第二遍——
 * 与 `guardReadPath` 的拒绝理由同一条纪律。
 */
function withheldNotice(withheld: readonly string[]): string {
  return (
    `（另有命中行落在凭证文件上，已剔除：${withheld.join('、')}。` +
    '任何沙箱模式下都不返回；需要其中的密钥请让用户自行配置。）'
  );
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

function filenameFilter(input: unknown): string | ToolResult | undefined {
  const raw = fieldOf(input, 'glob');
  if (raw === undefined) {
    return undefined;
  }
  const filter = typeof raw === 'string' ? raw.replace(/^\*\*\//, '') : '';
  if (
    filter.trim() === '' ||
    /[/\\\0]/.test(filter) ||
    ['?', '[', ']'].some((char) => filter.includes(char))
  ) {
    return toolFailure('invalid-input', 'glob 使用 * 匹配文件名，例如 *.py。目录请使用 path。');
  }
  return filter;
}

async function grepPathHint(context: ToolContext, path: unknown, root: string) {
  if (typeof path === 'string' && /[*?[]/.test(path) && !(await context.fs.exists(root))) {
    return toolFailure(
      'invalid-input',
      'path 需要已存在的目录或文件。按文件名筛选请传 glob，例如 {"glob":"*.py"}。',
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
    security: searchSecurity(),
    async execute(input: unknown, context: ToolContext): Promise<ToolResult> {
      const given = stringField(input, 'pattern');
      if (given === undefined || given === '') {
        return toolFailure('invalid-input', 'pattern 必须是非空字符串。');
      }
      // 归一在这里做，两条实现路径与宿主自带的实现都在它下游：
      // 「模式是什么方言」只能有一份答案。
      const pattern = decodeUnicodeEscapes(given);
      const requested = fieldOf(input, 'path');
      const guarded = guardConfinedReadPath(context, requested ?? context.policy.workspaceRoot);
      if (guarded.kind === 'rejected') {
        return guarded.result;
      }

      const filter = kind === 'grep' ? filenameFilter(input) : undefined;
      if (typeof filter === 'object') {
        return filter;
      }
      const hint =
        kind === 'grep' ? await grepPathHint(context, requested, guarded.path) : undefined;
      if (hint !== undefined) {
        return hint;
      }

      const request = { pattern, root: guarded.path, filenameGlob: filter };
      const limits = {
        ...(options.maxOutputBytes === undefined ? {} : { maxOutputBytes: options.maxOutputBytes }),
        ...(context.signal === undefined ? {} : { signal: context.signal }),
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

      /*
       * **剔除排在 `relativize` 之前**：凭证落点是绝对路径，而相对化会把工作区根
       * 那一段削掉——`TOPOS_HOME` 配在工作区里面时，削完就对不上了，而对不上的
       * 表现是这层保护静默失效。
       */
      const sifted = siftCredentialHits(observed.stdout, credentialPathsOf(context));
      const body = relativize(sifted.stdout, context.policy.workspaceRoot);
      const notice = sifted.withheld.length === 0 ? '' : withheldNotice(sifted.withheld);
      if (body === '') {
        return { ok: true, output: notice === '' ? `无匹配：${pattern}` : notice };
      }
      // 命中列表原样返回，截断交给 `tools.post-execute` 上的溢出策略。
      return { ok: true, output: notice === '' ? body : `${body}\n${notice}` };
    },
  };
}

/*
 * 查找根的边界只在 `path` 那一格说（三档共同的事实：工作区之外仅完全访问可查），
 * 描述里不再重复一遍——一条规则只在一处说。
 */
export function createGlobTool(options: SearchToolOptions): Tool {
  return createSearchTool('Glob', '按路径模式列出文件。', GLOB_SCHEMA, 'glob', options);
}

export function createGrepTool(options: SearchToolOptions): Tool {
  return createSearchTool(
    'Grep',
    '按正则查找文件内容，返回命中的文件与行号。',
    GREP_SCHEMA,
    'grep',
    options,
  );
}
