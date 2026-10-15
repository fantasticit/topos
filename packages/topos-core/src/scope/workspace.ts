/**
 * 工作区作用域与 `workspace.json`。
 *
 * 一条硬约束贯穿本模块：**工作区根就是沙箱边界**（design §2）。
 * `WorkspaceScope.root` 直接喂给 `SandboxPolicy.workspaceRoot`，
 * 不允许在别处再存一份「沙箱根」配置——两份配置必然漂移，漂移的那一刻边界就失效了。
 */
import path from 'node:path';

import type { DocStore } from '../store/types.js';

import { ScopeError, WorkspaceBoundaryError } from './errors.js';
import type { AgentHomeLayout, WorkspacePaths } from './home.js';
import {
  type PathResolver,
  assertSafePathSegment,
  containsPath,
  resolveRealPath,
  resolveWithinWorkspace,
} from './paths.js';

export const WORKSPACE_MANIFEST_VERSION = 1;

export interface WorkspaceManifest {
  readonly version: number;
  readonly id: string;
  readonly name: string;
  /** ISO 8601。 */
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly description?: string;
}

/**
 * 小文档的读写端口 —— 即存储第三个面 `DocStore` 的**消费侧最小子集**。
 *
 * 本模块只需要读和写，就只声明读和写：端口按消费者的需要裁剪，
 * 而不是把整套 store 接口拖进来（否则测试里替身要实现一堆用不到的方法，
 * 而任何一个多余方法都会变成将来换实现时的额外负担）。
 * `createLocalDocStore()` 天然满足它，不需要任何适配器。
 *
 * 运行时任何地方都不得绕过它直接写盘（design D4，ESLint 强制）。
 * 清单的原子性由 `DocStore.write` 承诺：读者要么看到旧的完整清单，
 * 要么看到新的完整清单——半截 `workspace.json` 等于工作区打不开。
 */
export type ScopeDocStore = Pick<DocStore, 'read' | 'write'>;

function invalidManifest(reason: string): ScopeError {
  return new ScopeError('INVALID_WORKSPACE_MANIFEST', `workspace.json 清单不合法：${reason}`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requireString(source: Record<string, unknown>, key: string): string {
  const value = source[key];
  if (typeof value !== 'string' || value === '') {
    throw invalidManifest(`字段 ${key} 必须是非空字符串。`);
  }
  return value;
}

/** 解析清单。未知字段一律丢弃，不带进运行时。 */
export function parseWorkspaceManifest(raw: string): WorkspaceManifest {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch (error) {
    throw invalidManifest(`不是合法 JSON（${(error as Error).message}）。`);
  }
  if (!isRecord(data)) {
    throw invalidManifest('顶层必须是对象。');
  }
  if (data.version !== WORKSPACE_MANIFEST_VERSION) {
    throw invalidManifest(
      `版本应为 ${WORKSPACE_MANIFEST_VERSION}，收到：${JSON.stringify(data.version)}`,
    );
  }
  const id = requireString(data, 'id');
  if (!isSafeWorkspaceId(id)) {
    throw invalidManifest(`id 不是合法的路径段：${id}`);
  }
  const description = data.description;
  return Object.freeze({
    version: WORKSPACE_MANIFEST_VERSION,
    id,
    name: requireString(data, 'name'),
    createdAt: requireString(data, 'createdAt'),
    updatedAt: requireString(data, 'updatedAt'),
    ...(typeof description === 'string' ? { description } : {}),
  });
}

function isSafeWorkspaceId(id: string): boolean {
  try {
    assertSafePathSegment(id, 'workspaceId');
    return true;
  } catch {
    return false;
  }
}

export function serializeWorkspaceManifest(manifest: WorkspaceManifest): string {
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

export interface CreateWorkspaceManifestInput {
  readonly id: string;
  /** 缺省时退化为 id。 */
  readonly name?: string | undefined;
  readonly description?: string | undefined;
  readonly now?: Date | undefined;
}

export function createWorkspaceManifest(input: CreateWorkspaceManifestInput): WorkspaceManifest {
  const id = assertSafePathSegment(input.id, 'workspaceId');
  const timestamp = (input.now ?? new Date()).toISOString();
  return Object.freeze({
    version: WORKSPACE_MANIFEST_VERSION,
    id,
    name: input.name ?? id,
    createdAt: timestamp,
    updatedAt: timestamp,
    ...(input.description === undefined ? {} : { description: input.description }),
  });
}

/** 读取清单。不存在返回 `null`；存在但损坏则抛错——静默当作不存在会悄悄丢掉整个工作区。 */
export async function readWorkspaceManifest(
  store: ScopeDocStore,
  paths: WorkspacePaths,
): Promise<WorkspaceManifest | null> {
  const raw = await store.read(paths.manifest);
  return raw === null ? null : parseWorkspaceManifest(raw);
}

/** 写入清单。清单里的 id 必须与它所在的目录一致，否则两者会各说各话。 */
export async function writeWorkspaceManifest(
  store: ScopeDocStore,
  paths: WorkspacePaths,
  manifest: WorkspaceManifest,
): Promise<void> {
  const dirName = path.basename(paths.dir);
  if (manifest.id !== dirName) {
    throw invalidManifest(`id（${manifest.id}）与所在目录（${dirName}）不一致。`);
  }
  await store.write(paths.manifest, serializeWorkspaceManifest(manifest));
}

export interface WorkspaceScope {
  readonly userId: string;
  readonly workspaceId: string;
  /** 工作区在 AGENT_HOME 下的目录（含 workspace.json、插件私有资产、sessions 等）。 */
  readonly dir: string;
  /**
   * **沙箱边界** —— 等同 `SandboxPolicy.workspaceRoot`，即 `<workspace>/files` 的真实路径。
   * agent 可见的工作区文件全部在它之内；AGENT_HOME 的其余部分不在其中。
   */
  readonly root: string;
  readonly paths: WorkspacePaths;
  readonly resolver: PathResolver;
}

export interface CreateWorkspaceScopeInput {
  readonly layout: AgentHomeLayout;
  readonly userId: string;
  readonly workspaceId: string;
  readonly resolver: PathResolver;
  /**
   * 沙箱边界。**不给即 `<wsid>/files`**（历史行为，一个字不变）。
   *
   * 给了就是用户自己挑的那个文件夹——工作空间因此可以是他的项目目录，而
   * 会话日志、清单、产物索引仍留在 AGENT_HOME 下的 `<wsid>/`，不跟着搬。
   */
  readonly root?: string | undefined;
}

/**
 * 建立工作区作用域。`files` 目录尚未创建也能用——
 * 逐段解析会把已存在的前缀按文件系统语义解析，尾段保留词法形式。
 */
export function createWorkspaceScope(input: CreateWorkspaceScopeInput): WorkspaceScope {
  const paths = input.layout.workspace(input.userId, input.workspaceId);
  const root =
    input.root === undefined
      ? resolveRealPath(paths.files, input.resolver)
      : assertKeepsLogsOutside(resolveRealPath(input.root, input.resolver), paths, input.resolver);
  return Object.freeze({
    userId: input.userId,
    workspaceId: input.workspaceId,
    dir: paths.dir,
    root,
    paths,
    resolver: input.resolver,
  });
}

/**
 * 边界不许把日志圈进去。
 *
 * 会话日志是整条审计链的根（"会话日志是唯一真相来源"）。它一旦落进 agent 可写的
 * 那片目录，agent 就能改自己的历史，而改过之后**没有任何地方看得出来**。
 *
 * 靠约定守不住这条：用户随手把工作空间指到一个父目录就会踩中，且不会有任何提示。
 * 所以这里当场拒绝，而不是接受之后祈祷没人这么干。
 */
function assertKeepsLogsOutside(
  root: string,
  paths: WorkspacePaths,
  resolver: PathResolver,
): string {
  const dir = resolveRealPath(paths.dir, resolver);
  if (containsPath(root, dir)) {
    throw new WorkspaceBoundaryError({
      workspaceRoot: root,
      requested: paths.dir,
      resolved: dir,
    });
  }
  return root;
}

/** 在工作区边界内解析路径，越界抛 `WorkspaceBoundaryError`。 */
export function resolveInWorkspace(scope: WorkspaceScope, requested: string): string {
  return resolveWithinWorkspace(scope.root, requested, scope.resolver);
}

/*
 * **`runtimeReadableRoots` 搬到 `runtime-access.ts` 去了。**
 *
 * 那里同时管着可写根的校验与「哪些文件改不得」的判定，三者是同一条边界的三个面：
 * 有人加一个可写根却忘了同步保护名单时，只有摆在一起才会被看见。
 */
