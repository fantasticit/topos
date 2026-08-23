/**
 * 路径规范化与工作区边界判定。
 *
 * **本模块是沙箱边界的判定依据**（`topos-sandbox` design D4 直接复用它），
 * 因此只有一条不可动摇的规则：
 *
 * > **先按文件系统语义解析（realpath），再做词法规范化。**
 *
 * 顺序颠倒就是安全漏洞：`link/..` 在词法上被抵消成 `link` 的父目录，
 * 而在文件系统语义下它是**软链目标**的父目录。先做词法规范化，
 * 一个指向工作区外的软链就能把 `..` 变成越狱通道。
 *
 * 文件系统访问以端口形式注入（`PathResolver`）：本包 ESLint 禁止 `src/` 下
 * import `node:fs`（design D4，仅 `src/store/local/` 与 `src/node/` 豁免），
 * 且**刻意没有默认值**——缺省一个「什么都不解析」的解析器等于默认关掉软链防护，
 * 属于 fail-open，与安全模型的 fail-closed 相悖。
 *
 * 生产实现是 `createNodePathResolver()`（`src/node/path-resolver.ts`），
 * 由组合根显式装配后传进来；本模块不知道、也不该知道它的存在。
 */
import path from 'node:path';

import { ScopeError, WorkspaceBoundaryError } from './errors.js';

/** 解析一个路径的真实位置；目标不存在或成环时抛错（语义同 `fs.realpathSync.native`）。 */
export type RealpathSync = (target: string) => string;

/** 读取软链目标；目标不是软链时抛错（语义同 `fs.readlinkSync`）。 */
export type ReadlinkSync = (target: string) => string;

export interface PathResolver {
  readonly realpath: RealpathSync;
  /**
   * **必选**：用于处理**悬空软链**（软链存在但目标不存在，此时 realpath 会失败）。
   *
   * 曾经它是可选的，缺省时悬空软链退化为词法路径——那等于默认关掉一整类越狱防护：
   * 攻击者先造一个指向工作区外、目标尚不存在的软链，边界判定把它当成
   * 「工作区内的普通目录」放行，随后的写入顺着软链落到边界之外。
   * 「端口没提供就降级」在别处是宽容，在边界判定上是 fail-open。
   */
  readonly readlink: ReadlinkSync;
}

/** 软链跟随的最大层数。超过即判定成环——真实路径不会需要这么多层。 */
const MAX_SYMLINK_DEPTH = 40;

/** Windows 上 `/` 与 `\` 都是分隔符；POSIX 上 `\` 是合法文件名字符，不能当分隔符切。 */
const SEPARATOR_PATTERN = path.sep === '\\' ? /[\\/]+/ : /\/+/;

const UNSAFE_SEGMENTS = new Set(['', '.', '..']);

/**
 * 纯词法规范化：折叠 `.`、`..`、重复分隔符，并去掉尾部分隔符。
 *
 * **它不认识软链**。单独使用只对「已经过 realpath 的路径」或
 * 「明确不参与边界判定的路径」安全。
 */
export function normalizeLexically(target: string): string {
  if (target === '') {
    throw new ScopeError('INVALID_PATH', '路径不能为空字符串。');
  }
  const normalized = path.normalize(target);
  const { root } = path.parse(normalized);
  if (normalized.length > root.length && normalized.endsWith(path.sep)) {
    return normalized.slice(0, -1);
  }
  return normalized;
}

function requireAbsolute(target: string): string {
  if (target.trim() === '') {
    throw new ScopeError('INVALID_PATH', '路径不能为空字符串。');
  }
  if (!path.isAbsolute(target)) {
    throw new ScopeError('INVALID_PATH', `路径必须是绝对路径，收到：${target}`);
  }
  return target;
}

/**
 * 拼接基准目录与相对路径，**刻意不做归一化**。
 *
 * 不能用 `path.join`：它会当场把 `..` 折叠掉，那正是必须留到 realpath 之后才能做的事。
 */
function concatPreservingSegments(base: string, relative: string): string {
  return `${base}${path.sep}${relative}`;
}

function splitSegments(absolute: string): { root: string; segments: string[] } {
  const { root } = path.parse(absolute);
  const segments = absolute
    .slice(root.length)
    .split(SEPARATOR_PATTERN)
    .filter((segment) => segment !== '' && segment !== '.');
  return { root, segments };
}

function attempt(action: () => string): string | null {
  try {
    return action();
  } catch {
    return null;
  }
}

/**
 * 解析单个路径段。三种结局：
 *  1. realpath 成功 —— 采信文件系统给出的真实位置；
 *  2. realpath 失败但它是软链（悬空）—— 按软链目标继续解析，**不退回词法路径**；
 *  3. 都失败 —— 该段尚不存在，保留词法路径（新建文件的正常场景）。
 */
function resolveSegment(candidate: string, resolver: PathResolver, depth: number): string {
  const real = attempt(() => resolver.realpath(candidate));
  if (real !== null) {
    return real;
  }
  const link = attempt(() => resolver.readlink(candidate));
  if (link === null) {
    return candidate;
  }
  const target = path.isAbsolute(link)
    ? link
    : concatPreservingSegments(path.dirname(candidate), link);
  return resolveByFilesystem(target, resolver, depth + 1);
}

function resolveByFilesystem(absolute: string, resolver: PathResolver, depth: number): string {
  if (depth > MAX_SYMLINK_DEPTH) {
    throw new ScopeError(
      'SYMLINK_LOOP',
      `软链跟随超过 ${MAX_SYMLINK_DEPTH} 层，判定为成环：${absolute}`,
    );
  }
  const { root, segments } = splitSegments(absolute);
  let current = root;
  for (const segment of segments) {
    if (segment === '..') {
      // 此处 `current` 已是真实路径，取其父目录才是文件系统语义下的 `..`。
      current = path.dirname(current);
      continue;
    }
    current = resolveSegment(path.join(current, segment), resolver, depth);
  }
  return current;
}

/**
 * 把一个绝对路径解析成规范的真实路径：**先 realpath 逐段解析，再词法规范化**。
 *
 * 尾部尚不存在的段保留词法形式（否则无法表达「即将创建的文件」），
 * 但已存在的前缀一律采信文件系统。
 */
export function resolveRealPath(target: string, resolver: PathResolver): string {
  return normalizeLexically(resolveByFilesystem(requireAbsolute(target), resolver, 0));
}

export interface ResolveWorkspaceRootOptions {
  readonly resolver: PathResolver;
  /** 相对路径的基准目录，默认取进程 cwd。基准目录本身同样经文件系统解析。 */
  readonly base?: string | undefined;
}

/**
 * 解析工作区根。**返回值即 `SandboxPolicy.workspaceRoot`**——
 * 工作区切换就是沙箱边界切换，不存在第二份配置。
 */
export function resolveWorkspaceRoot(input: string, options: ResolveWorkspaceRootOptions): string {
  if (input.trim() === '') {
    throw new ScopeError('INVALID_PATH', '工作区根路径不能为空字符串。');
  }
  const base = options.base ?? process.cwd();
  const absolute = path.isAbsolute(input) ? input : concatPreservingSegments(base, input);
  return resolveRealPath(absolute, options.resolver);
}

/**
 * 判断 `candidate` 是否落在 `root` 之内（含 root 自身）。
 *
 * 两个参数都必须**已经过 `resolveRealPath`**——本函数只做词法比较，
 * 给它未解析的路径等于没做边界检查。
 *
 * 比较时补上分隔符：裸 `startsWith` 会把 `/ws-evil` 判成 `/ws` 的子路径。
 * 注意本实现区分大小写；大小写不敏感的文件系统（macOS 默认 / Windows）
 * 需要在沙箱阶段按后端补充规则，此处不擅自 lowercase——那会在
 * 大小写敏感的卷上制造假阳性。
 */
export function containsPath(root: string, candidate: string): boolean {
  const normalizedRoot = normalizeLexically(root);
  const normalizedCandidate = normalizeLexically(candidate);
  if (normalizedCandidate === normalizedRoot) {
    return true;
  }
  const prefix = normalizedRoot.endsWith(path.sep)
    ? normalizedRoot
    : `${normalizedRoot}${path.sep}`;
  return normalizedCandidate.startsWith(prefix);
}

/**
 * 以工作区根为基准解析一个路径，**不做任何边界判定**。
 *
 * 单独转出来，是因为「怎么解析」与「解析出来的东西许不许碰」是两个问题，而**解析
 * 这一半只许有一份实现**：相对路径以哪儿为基准、`..` 在软链下折到哪儿、尚不存在的
 * 尾段怎么留——这三件事各写一遍必然漂移，而漂移的表现是「某种写法能穿出去」。
 *
 * 边界判定由调用方接着做，且做法按调用方的语义各不相同：
 * {@link resolveWithinWorkspace} 判「在不在工作区里」，工具面的写入闸判
 * 「在不在**本次运行的可写根**里」（`tools/guard.ts`）——后者跟着沙箱模式走，
 * 因此它要的是这一半，不是整条。
 */
export function resolveFromWorkspace(
  workspaceRoot: string,
  requested: string,
  resolver: PathResolver,
): string {
  const root = resolveRealPath(workspaceRoot, resolver);
  const absolute = path.isAbsolute(requested)
    ? requested
    : concatPreservingSegments(root, requested);
  return resolveRealPath(absolute, resolver);
}

/**
 * 在工作区内解析一个路径，越界即抛 `WorkspaceBoundaryError`。
 *
 * 相对路径以工作区根为基准。绝对路径同样要过边界检查——
 * 「调用方给的是绝对路径所以它知道自己在干什么」是最贵的假设之一。
 */
export function resolveWithinWorkspace(
  workspaceRoot: string,
  requested: string,
  resolver: PathResolver,
): string {
  const root = resolveRealPath(workspaceRoot, resolver);
  const resolved = resolveFromWorkspace(root, requested, resolver);
  if (!containsPath(root, resolved)) {
    throw new WorkspaceBoundaryError({ workspaceRoot: root, requested, resolved });
  }
  return resolved;
}

/**
 * 单个路径段是否安全：非空、不是 `.` / `..`、不含分隔符与 NUL、首尾无空白。
 * 用户 id、工作区 id、会话 id、callId 都必须过这一关，否则它们能穿出 AGENT_HOME。
 */
export function isSafePathSegment(value: unknown): value is string {
  if (typeof value !== 'string' || UNSAFE_SEGMENTS.has(value)) {
    return false;
  }
  if (value.includes('\0') || value.includes('/') || value.includes('\\')) {
    return false;
  }
  return value.trim() === value;
}

export function assertSafePathSegment(value: unknown, label: string): string {
  if (!isSafePathSegment(value)) {
    throw new ScopeError(
      'INVALID_PATH_SEGMENT',
      `${label} 不是合法的路径段（不得为空、'.'、'..'，不得含路径分隔符或首尾空白），收到：${String(value)}`,
    );
  }
  return value;
}
