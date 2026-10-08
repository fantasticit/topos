/**
 * `AGENT_HOME` 的位置与目录布局（design §2）。
 *
 * ```
 * <AGENT_HOME>/
 *   users/<uid>/
 *     profile.json
 *     memory/*.jsonl
 *     workspaces/<wsid>/
 *       workspace.json
 *       files/                  # ← 沙箱 workspace-write 的根
 *       teams/ experts/ memory/
 *       sessions-v2/<sid>/      # 目录名随协议主版本走，见 SESSIONS_DIRNAME
 *         events-00000.jsonl    # 分片
 *         spans.jsonl
 *         spill/<callId>.txt
 *   plugins/<pkg>/
 * ```
 *
 * 本模块**只算路径，不碰文件系统**：创建目录、读写文件一律走 store 接缝（design D4）。
 * 每一个来自外部的标识符都经 `assertSafePathSegment` 校验——
 * 一个没被拦住的 `..` 就能让「AGENT_HOME 内的路径」变成任意路径。
 */
import os from 'node:os';
import path from 'node:path';

import { PROTOCOL_MAJOR_VERSION } from '../protocol/version.js';

import { ScopeError } from './errors.js';
import {
  type PathResolver,
  assertSafePathSegment,
  normalizeLexically,
  resolveRealPath,
} from './paths.js';

export const AGENT_HOME_DIRNAME = '.topos';
export const AGENT_HOME_ENV_VAR = 'TOPOS_HOME';

/**
 * 工作区下会话日志所在的目录名，**随协议主版本走**（design §23.3）。
 *
 * 会话日志本身没有版本字段（主版本拒收只发生在线上帧解码），所以断代不靠在日志里
 * 写版本头，而靠换目录：主版本抬一次，会话就换一个家。旧主版本的目录留在盘上不删，
 * 但布局不再给出它的路径——两个组合根（CLI 与 Host）列会话、开会话、追加事件都只经
 * 这里取路径，于是「旧会话不再被列出、读取或写入」只有这一处判据。
 *
 * v1 时代的目录名是 `sessions`；v2 起统一为 `sessions-v<major>`。
 */
export const SESSIONS_DIRNAME = `sessions-v${PROTOCOL_MAJOR_VERSION}`;

/** 事件分片文件名的前缀与最小位宽。 */
export const EVENT_SEGMENT_PREFIX = 'events-';
export const EVENT_SEGMENT_SUFFIX = '.jsonl';
const EVENT_SEGMENT_DIGITS = 5;

/**
 * 平台自用、`dataDir(name)` 不许发出去的目录名（两层作用域共用一张表）。
 *
 * **只列平台自己占的名字**：用户层与工作区层布局里 core 构造的每一个子路径、上一代与
 * 现行的会话日志目录、对象库。插件的目录名（哪怕是 core 布局里仍留着旧字段的那几个）
 * 一概不进来——把某个插件的名字写进这张表，等于把它的领域词汇写进 core。
 *
 * 这是安全判据，不是命名建议：插件拿到 `dataDir(SESSIONS_DIRNAME)` 就能直接改写会话
 * 日志，而会话日志是整条审计链的根。上一代 `sessions` 目录同样留在盘上，同样拒绝。
 */
export const CORE_RESERVED_DATA_DIR_NAMES: readonly string[] = Object.freeze([
  'profile.json',
  'security',
  'workspaces',
  'workspace.json',
  'files',
  'experts',
  'sessions',
  SESSIONS_DIRNAME,
  'blobs',
]);

const RESERVED_DATA_DIR_NAMES: ReadonlySet<string> = new Set(CORE_RESERVED_DATA_DIR_NAMES);

/**
 * 数据目录名的形状：小写字母数字与连字符，1–64 位，首尾不是连字符。
 *
 * 比 `assertSafePathSegment` 严一档是刻意的：只许小写，是因为 macOS / Windows 的缺省
 * 文件系统大小写不敏感，`Security` 与 `security` 是同一个目录，大小写放开保留表就漏了；
 * 不许 `.`，是因为 Windows 会吞掉尾点，`security.` 落到的仍是 `security`。
 */
const DATA_DIR_NAME_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/u;

/** 校验插件申请的数据目录名，不合法或命中平台保留名一律抛 `INVALID_PATH_SEGMENT`。 */
export function assertDataDirName(name: unknown): string {
  const segment = assertSafePathSegment(name, 'dataDir');
  if (!DATA_DIR_NAME_PATTERN.test(segment)) {
    throw new ScopeError(
      'INVALID_PATH_SEGMENT',
      `dataDir 只接受小写字母、数字与连字符组成的单段名字（1–64 位，首尾不是连字符），收到：${segment}`,
    );
  }
  if (RESERVED_DATA_DIR_NAMES.has(segment)) {
    throw new ScopeError('INVALID_PATH_SEGMENT', `dataDir 不能使用平台保留的目录名：${segment}`);
  }
  return segment;
}

/** 作用域目录下某块插件数据的路径：`<scopeDir>/<name>`，不加任何前缀。 */
function dataDirOf(scopeDir: string, name: string): string {
  return path.join(scopeDir, assertDataDirName(name));
}

export interface UserPaths {
  readonly dir: string;
  readonly profile: string;
  readonly memoryDir: string;
  readonly security: string;
  readonly workspacesDir: string;
  /** 用户层插件数据目录 `users/<uid>/<name>`；`name` 经 `assertDataDirName`。 */
  dataDir(name: string): string;
}

export interface WorkspacePaths {
  readonly dir: string;
  /** `workspace.json`。 */
  readonly manifest: string;
  /** 沙箱 workspace-write 的根。 */
  readonly files: string;
  readonly teams: string;
  readonly experts: string;
  readonly memory: string;
  readonly sessions: string;
  /** 工作区审批模式与一条规则一个文档的治理目录。 */
  readonly security: string;
  /** 工作区层插件数据目录 `workspaces/<wsid>/<name>`；`name` 经 `assertDataDirName`。 */
  dataDir(name: string): string;
}

export interface SessionPaths {
  readonly dir: string;
  readonly spans: string;
  readonly spillDir: string;
  /** 第 `index` 个事件分片的路径。 */
  eventsSegment(index: number): string;
  /** 某次工具调用的溢出文件路径。 */
  spillFile(callId: string): string;
}

export interface AgentHomeLayout {
  readonly root: string;
  readonly usersDir: string;
  readonly pluginsDir: string;
  user(userId: string): UserPaths;
  workspace(userId: string, workspaceId: string): WorkspacePaths;
  session(userId: string, workspaceId: string, sessionId: string): SessionPaths;
  plugin(packageName: string): string;
}

export interface ResolveAgentHomeInput {
  /** 显式配置，优先级最高。 */
  readonly configured?: string | undefined;
  /** 环境变量表，默认取 `process.env`。 */
  readonly env?: Readonly<Record<string, string | undefined>> | undefined;
  /** 用户主目录，默认取 `os.homedir()`。 */
  readonly homedir?: string | undefined;
  /**
   * 给了就按文件系统语义解析（先 realpath 再词法规范化）。
   * 不给则只做词法规范化——AGENT_HOME 不是沙箱边界，且它常常尚未创建，
   * 强制解析会在首次启动时失败。
   */
  readonly resolver?: PathResolver | undefined;
}

function firstNonBlank(candidates: readonly (string | undefined)[]): string | null {
  for (const candidate of candidates) {
    if (candidate !== undefined && candidate.trim() !== '') {
      return candidate.trim();
    }
  }
  return null;
}

/** 解析 `AGENT_HOME`：显式配置 > 环境变量 > `~/.topos`。 */
export function resolveAgentHome(input: ResolveAgentHomeInput = {}): string {
  const env = input.env ?? process.env;
  const override = firstNonBlank([input.configured, env[AGENT_HOME_ENV_VAR]]);
  const target =
    override === null ? path.join(requireHomedir(input.homedir), AGENT_HOME_DIRNAME) : override;
  const absolute = path.isAbsolute(target) ? target : path.resolve(target);
  return input.resolver === undefined
    ? normalizeLexically(absolute)
    : resolveRealPath(absolute, input.resolver);
}

function requireHomedir(provided: string | undefined): string {
  const homedir = firstNonBlank([provided, os.homedir()]);
  if (homedir === null) {
    throw new ScopeError(
      'INVALID_PATH',
      `无法确定用户主目录，请显式配置 AGENT_HOME 或设置 ${AGENT_HOME_ENV_VAR}。`,
    );
  }
  return homedir;
}

/** 事件分片文件名。序号按五位补零，超过五位不截断——截断会让两个分片同名。 */
export function formatEventSegmentName(index: number): string {
  if (!Number.isInteger(index) || index < 0) {
    throw new ScopeError('INVALID_PATH_SEGMENT', `分片序号必须是非负整数，收到：${String(index)}`);
  }
  return `${EVENT_SEGMENT_PREFIX}${String(index).padStart(EVENT_SEGMENT_DIGITS, '0')}${EVENT_SEGMENT_SUFFIX}`;
}

function pluginSegments(packageName: string): string[] {
  const parts = packageName.split('/');
  if (parts.length > 2 || (parts.length === 2 && !(parts[0] ?? '').startsWith('@'))) {
    throw new ScopeError(
      'INVALID_PATH_SEGMENT',
      `plugin 包名只允许 <name> 或 @<scope>/<name> 两种形态，收到：${packageName}`,
    );
  }
  return parts.map((part) => assertSafePathSegment(part, 'plugin'));
}

function buildUserPaths(usersDir: string, userId: string): UserPaths {
  const dir = path.join(usersDir, assertSafePathSegment(userId, 'userId'));
  return Object.freeze({
    dir,
    profile: path.join(dir, 'profile.json'),
    memoryDir: path.join(dir, 'memory'),
    security: path.join(dir, 'security'),
    workspacesDir: path.join(dir, 'workspaces'),
    dataDir: (name: string) => dataDirOf(dir, name),
  });
}

function buildWorkspacePaths(user: UserPaths, workspaceId: string): WorkspacePaths {
  const dir = path.join(user.workspacesDir, assertSafePathSegment(workspaceId, 'workspaceId'));
  return Object.freeze({
    dir,
    manifest: path.join(dir, 'workspace.json'),
    files: path.join(dir, 'files'),
    teams: path.join(dir, 'teams'),
    experts: path.join(dir, 'experts'),
    memory: path.join(dir, 'memory'),
    sessions: path.join(dir, SESSIONS_DIRNAME),
    security: path.join(dir, 'security'),
    dataDir: (name: string) => dataDirOf(dir, name),
  });
}

function buildSessionPaths(workspace: WorkspacePaths, sessionId: string): SessionPaths {
  const dir = path.join(workspace.sessions, assertSafePathSegment(sessionId, 'sessionId'));
  const spillDir = path.join(dir, 'spill');
  return Object.freeze({
    dir,
    spans: path.join(dir, 'spans.jsonl'),
    spillDir,
    eventsSegment: (index: number) => path.join(dir, formatEventSegmentName(index)),
    spillFile: (callId: string) =>
      path.join(spillDir, `${assertSafePathSegment(callId, 'callId')}.txt`),
  });
}

/** 由 `AGENT_HOME` 根路径派生整套布局。根必须是绝对路径。 */
export function createAgentHomeLayout(root: string): AgentHomeLayout {
  if (!path.isAbsolute(root)) {
    throw new ScopeError('INVALID_PATH', `AGENT_HOME 必须是绝对路径，收到：${root}`);
  }
  const normalizedRoot = normalizeLexically(root);
  const usersDir = path.join(normalizedRoot, 'users');
  const pluginsDir = path.join(normalizedRoot, 'plugins');

  const user = (userId: string): UserPaths => buildUserPaths(usersDir, userId);
  const workspace = (userId: string, workspaceId: string): WorkspacePaths =>
    buildWorkspacePaths(user(userId), workspaceId);

  return Object.freeze({
    root: normalizedRoot,
    usersDir,
    pluginsDir,
    user,
    workspace,
    session: (userId: string, workspaceId: string, sessionId: string) =>
      buildSessionPaths(workspace(userId, workspaceId), sessionId),
    plugin: (packageName: string) => path.join(pluginsDir, ...pluginSegments(packageName)),
  });
}
