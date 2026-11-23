/**
 * 查找引擎：只经 `WorkspaceFs` 端口，不 spawn 任何外部程序
 * （`topos-windows-runnable` D-W3）。
 *
 * 存在的理由是 Windows：`POSIX_SEARCH_COMMANDS` 写死 `/usr/bin/find` / `/usr/bin/grep`，
 * 那两个文件在 Windows 上不存在，于是 Glob / Grep 对模型直接消失。这条路径**仍然
 * 不穿沙箱**（`topos-sandbox` D5），只是把「起一个进程」换成了「读一个端口」。
 *
 * 三条纪律：
 *
 *  1. **不 import `node:fs`。** 碰盘只经端口——`src/tools/` 里一旦出现一次直接
 *     读盘，工作区边界就多了一条不经 `guardReadPath` 的入口。
 *  2. **不新写 walker。** `WorkspaceFs.listFiles` 已经递归普通文件、不跟随符号链接、
 *     按路径排序；再写一份必然与它漂移，而漂移的表现是「某种链接能穿出去」。
 *  3. **语义对齐 POSIX 缺省，而不是对齐「常见 glob 库」。** 见下。
 *
 * ## 与 `find -path` / `grep -I` 的同形与差异
 *
 * `find -path` 的 `*` **跨越路径分隔符**（它不带 `FNM_PATHNAME`），所以 `*.ts` 的
 * 含义是「任意深度下以 `.ts` 结尾」。绝大多数 glob 库默认相反——用它们的话
 * `*.ts` 只剩根目录那一层，而模型看到的现象是「文件明明在，Glob 说没有」。
 *
 * 已知差异，不藏着：
 *
 *  - **正则方言**：这里用 JavaScript `RegExp`。分叉已经收窄过两次（起因是一次实测：
 *    查中文回来「unicode escape 有问题」）——POSIX 那条改用 `-E`（ERE），
 *    而 `\uXXXX` / `\u{...}` / `\x{...}` 由**工具层**统一解码成字面字符，两条路径
 *    拿到的是同一个模式（见 `search.ts` 的 `decodeUnicodeEscapes`）。**剩下的差异
 *    仍然存在**：`\d` / `\w` / `\b` 与全 ASCII 码点（U+0000–U+007F）的转义在 ERE 上
 *    不成立，在这里成立。彻底对齐要么把 Unix 切到 `-P`（不是每台机器都有），
 *    要么在这里实现一个 ERE 子集——都是独立的一项。
 *  - **路径分隔符**：模式里的 `/` 与 `\` 都当分隔符匹配。模型产出的是 `src/*.ts`，
 *    而 Windows 上的真实路径是 `src\a.ts`；不认这一条，Windows 上带目录前缀的模式
 *    全都不命中。
 *  - **行尾**：CRLF 文件的 `\r` 不进输出。`grep` 会把它留在行里（它只按 `\n` 切），
 *    但那个 `\r` 进了模型上下文只会变成噪声与对不齐的引用。
 */
import path from 'node:path';

import type { ProcessRunResult, WorkspaceFileEntry, WorkspaceFs } from './ports.js';
import type { SearchCommandRequest } from './search.js';

/** POSIX 的约定：0 有命中，1 没命中，≥2 才是出错。 */
const NO_MATCH_EXIT_CODE = 1;
const FAILED_EXIT_CODE = 2;

/** 引擎不带缺省限额：缺省是工具那一层的策略，端口只执行给定的额度。 */
export interface SearchRunLimits {
  readonly timeoutMs: number;
  readonly maxOutputBytes?: number | undefined;
  readonly signal?: AbortSignal | undefined;
}

/**
 * 与 `SearchCommands` 平行的另一条实现：前者构造 argv 交给运行器，后者自己出结果。
 * 两者都返回 `ProcessRunResult`，因此工具那边的失败归因（退出码 1 不是错误）
 * 只有一份实现。
 */
export interface SearchEngine {
  glob(request: SearchCommandRequest, limits: SearchRunLimits): Promise<ProcessRunResult>;
  grep(request: SearchCommandRequest, limits: SearchRunLimits): Promise<ProcessRunResult>;
}

const REGEXP_METACHARS = /[.*+?^${}()|[\]\\]/g;

function escapeRegExp(literal: string): string {
  return literal.replace(REGEXP_METACHARS, '\\$&');
}

/** 路径里可能有换行（POSIX 允许），所以跨越一切的写法是 `[\s\S]` 而不是 `.`。 */
const ANY = '[\\s\\S]';

/** 模式里的一段字符类原样带过；没有闭合的 `[` 退回字面量。 */
function classAt(
  pattern: string,
  open: number,
): { readonly source: string; readonly next: number } {
  const close = pattern.indexOf(']', open + 1);
  if (close === -1) {
    return { source: '\\[', next: open + 1 };
  }
  const body = pattern.slice(open + 1, close);
  const negated = body.startsWith('!') ? `^${body.slice(1)}` : body;
  return { source: `[${negated}]`, next: close + 1 };
}

function globToSource(pattern: string): string {
  let source = '';
  let index = 0;
  while (index < pattern.length) {
    const char = pattern[index] ?? '';
    if (char === '*') {
      source += `${ANY}*`;
      index += 1;
    } else if (char === '?') {
      source += ANY;
      index += 1;
    } else if (char === '[') {
      const parsed = classAt(pattern, index);
      source += parsed.source;
      index = parsed.next;
    } else if (char === '/' || char === '\\') {
      source += '[\\\\/]';
      index += 1;
    } else {
      source += escapeRegExp(char);
      index += 1;
    }
  }
  return source;
}

/** 模式挂在 `root` 之后：与 `find -path "${root}${sep}${pattern}"` 同形。 */
function globMatcher(root: string, pattern: string): RegExp {
  return new RegExp(`^${escapeRegExp(root + path.sep)}${globToSource(pattern)}$`);
}

/**
 * 输出收集器：按字节记账，撞上上限就停在**完整行**的边界上。
 *
 * 不把最后一行切一半：`ProcessRunner` 的截断留下的是字节前缀（进程被杀掉了，
 * 没得选），这里有得选，而半行 UTF-8 进上下文只会变成替换字符。
 */
class Output {
  private readonly parts: string[] = [];
  private bytes = 0;
  public truncated = false;

  public constructor(private readonly limit: number | undefined) {}

  /** 返回 `false` 表示已经装不下了，调用方应当停止枚举。 */
  public add(line: string): boolean {
    if (this.truncated) {
      return false;
    }
    const size = Buffer.byteLength(line, 'utf8') + 1;
    if (this.limit !== undefined && this.bytes + size > this.limit) {
      this.truncated = true;
      return false;
    }
    this.parts.push(line);
    this.bytes += size;
    return true;
  }

  public get text(): string {
    return this.parts.length === 0 ? '' : `${this.parts.join('\n')}\n`;
  }
}

function resultOf(output: Output, matched: boolean): ProcessRunResult {
  return {
    exitCode: matched ? 0 : NO_MATCH_EXIT_CODE,
    outputTruncated: output.truncated,
    stderr: '',
    stdout: output.text,
    timedOut: false,
  };
}

function failed(message: string): ProcessRunResult {
  return {
    exitCode: FAILED_EXIT_CODE,
    outputTruncated: false,
    stderr: message,
    stdout: '',
    timedOut: false,
  };
}

/**
 * 超时。`exitCode` 必须是 `null` 而不是 1——1 的含义是「找完了，没有」，
 * 用它报超时等于对模型撒谎：它会据此断定文件不存在。
 */
function timedOut(): ProcessRunResult {
  return {
    exitCode: null,
    outputTruncated: false,
    stderr: '查找超时。',
    stdout: '',
    timedOut: true,
  };
}

/** 含 NUL 即视作二进制（对应 `grep -I`）：一坨乱码进上下文既没用又贵。 */
function isBinary(bytes: Uint8Array): boolean {
  return bytes.includes(0);
}

const DECODER = new TextDecoder('utf-8');

function linesOf(bytes: Uint8Array): readonly string[] {
  const text = DECODER.decode(bytes);
  const split = text.split('\n');
  // 末尾换行切出来的空串不是一行；文件不以换行结尾时最后一段是。
  if (split[split.length - 1] === '') {
    split.pop();
  }
  return split.map((line) => (line.endsWith('\r') ? line.slice(0, -1) : line));
}

/** 枚举的每一步之前都过一次墙钟：一个大仓库的 `listFiles` 之后还有成千次读。 */
class Deadline {
  private readonly startedAt = Date.now();

  public constructor(private readonly timeoutMs: number) {}

  public get expired(): boolean {
    return Date.now() - this.startedAt >= this.timeoutMs;
  }
}

async function collectGlob(
  fs: WorkspaceFs,
  request: SearchCommandRequest,
  limits: SearchRunLimits,
): Promise<ProcessRunResult> {
  const matcher = globMatcher(request.root, request.pattern);
  const output = new Output(limits.maxOutputBytes);
  const deadline = new Deadline(limits.timeoutMs);
  let matched = false;

  for (const entry of await fs.listFiles(request.root)) {
    if (deadline.expired || limits.signal?.aborted === true) {
      return timedOut();
    }
    if (!matcher.test(entry.path)) {
      continue;
    }
    matched = true;
    if (!output.add(entry.path)) {
      break;
    }
  }
  return resultOf(output, matched);
}

/** 单个文件的命中行。返回 `false` 表示输出已满，外层应当停止。 */
function scanFile(
  entry: WorkspaceFileEntry,
  bytes: Uint8Array,
  matcher: RegExp,
  output: Output,
): { readonly matched: boolean; readonly full: boolean } {
  let matched = false;
  const lines = linesOf(bytes);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    if (!matcher.test(line)) {
      continue;
    }
    matched = true;
    if (!output.add(`${entry.path}:${index + 1}:${line}`)) {
      return { matched, full: true };
    }
  }
  return { matched, full: false };
}

async function collectGrep(
  fs: WorkspaceFs,
  request: SearchCommandRequest,
  limits: SearchRunLimits,
): Promise<ProcessRunResult> {
  let matcher: RegExp;
  let filename: RegExp | undefined;
  try {
    matcher = new RegExp(request.pattern);
    if (request.filenameGlob !== undefined) {
      filename = new RegExp(`^${globToSource(request.filenameGlob)}$`);
    }
  } catch (error) {
    // 无效正则是**查找失败**（≥2），不是「没找到」：模型据此该改模式，不该改结论。
    return failed(`无效的正则模式：${error instanceof Error ? error.message : String(error)}`);
  }

  const output = new Output(limits.maxOutputBytes);
  const deadline = new Deadline(limits.timeoutMs);
  let matched = false;

  for (const entry of await fs.listFiles(request.root, { includeRootFile: true })) {
    if (deadline.expired || limits.signal?.aborted === true) {
      return timedOut();
    }
    if (filename !== undefined && !filename.test(path.basename(entry.path))) {
      continue;
    }
    const bytes = await fs.readBytes(entry.path).catch(() => undefined);
    if (bytes === undefined || isBinary(bytes)) {
      continue;
    }
    const scanned = scanFile(entry, bytes, matcher, output);
    matched = matched || scanned.matched;
    if (scanned.full) {
      break;
    }
  }
  return resultOf(output, matched);
}

/**
 * 引擎实例本身无状态：每次调用自带限额与截止时刻，两次并发查找互不影响。
 */
export function createWorkspaceSearchEngine(fs: WorkspaceFs): SearchEngine {
  return Object.freeze({
    glob: (request: SearchCommandRequest, limits: SearchRunLimits): Promise<ProcessRunResult> =>
      collectGlob(fs, request, limits),
    grep: (request: SearchCommandRequest, limits: SearchRunLimits): Promise<ProcessRunResult> =>
      collectGrep(fs, request, limits),
  });
}
