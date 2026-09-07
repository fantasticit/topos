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
 *       skills/ workflows/ teams/ experts/ memory/ work/
 *       sessions/<sid>/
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

import { ScopeError } from './errors.js';
import {
  type PathResolver,
  assertSafePathSegment,
  normalizeLexically,
  resolveRealPath,
} from './paths.js';

export const AGENT_HOME_DIRNAME = '.topos';
export const AGENT_HOME_ENV_VAR = 'TOPOS_HOME';

/** 事件分片文件名的前缀与最小位宽。 */
export const EVENT_SEGMENT_PREFIX = 'events-';
export const EVENT_SEGMENT_SUFFIX = '.jsonl';
const EVENT_SEGMENT_DIGITS = 5;

export interface UserPaths {
  readonly dir: string;
  readonly profile: string;
  readonly memoryDir: string;
  readonly security: string;
  readonly workspacesDir: string;
}

export interface WorkspacePaths {
  readonly dir: string;
  /** `workspace.json`。 */
  readonly manifest: string;
  /** 沙箱 workspace-write 的根。 */
  readonly files: string;
  readonly skills: string;
  readonly workflows: string;
  readonly teams: string;
  readonly experts: string;
  readonly memory: string;
  readonly work: string;
  readonly sessions: string;
  /**
   * 资料库：产物索引所在的目录。
   *
   * 在 `<wsid>/` 之下而**不在 `<wsid>/files/` 之内**，与会话日志同一条理由：
   * 它必须在 agent 可写范围之外，否则受限进程可以篡改已发布的产物记录，
   * 而「发布即快照、此后不可变」正是靠这条边界成立的。
   */
  readonly library: string;
  /** 工作区审批模式与一条规则一个文档的治理目录。 */
  readonly security: string;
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
  });
}

function buildWorkspacePaths(user: UserPaths, workspaceId: string): WorkspacePaths {
  const dir = path.join(user.workspacesDir, assertSafePathSegment(workspaceId, 'workspaceId'));
  return Object.freeze({
    dir,
    manifest: path.join(dir, 'workspace.json'),
    files: path.join(dir, 'files'),
    skills: path.join(dir, 'skills'),
    workflows: path.join(dir, 'workflows'),
    teams: path.join(dir, 'teams'),
    experts: path.join(dir, 'experts'),
    memory: path.join(dir, 'memory'),
    work: path.join(dir, 'work'),
    sessions: path.join(dir, 'sessions'),
    library: path.join(dir, 'library'),
    security: path.join(dir, 'security'),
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
