import { mkdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { containsPath, resolveRealPath, openSessionLog, type SessionEvent } from '@topos/core';
import type { ToposHost } from './host.js';
import { HostError } from './errors.js';

export interface TaskSeed {
  workspaceId: string;
  sessionId: string;
  importId: string;
  events: readonly SessionEvent[];
  title?: string;
  evidence: readonly { key: string; text: string; at?: number }[];
}
function markerKey(dir: string) {
  return path.join(dir, 'task-import.json');
}

/** 本机发布点是同文件系统目录改名；准备目录不在会话枚举树内。 */
export async function publishTaskSeed(
  host: ToposHost,
  seed: TaskSeed,
  signal?: AbortSignal,
  cancelled?: () => Promise<boolean>,
): Promise<void> {
  const process = host.process;
  if (process.storage.id !== 'local' || process.docs.runExclusive === undefined) {
    throw new HostError('IMPORT_UNAVAILABLE', '当前存储不支持本机任务导入。请使用本机存储后重试。');
  }
  const paths = process.layout.workspace(host.userId, seed.workspaceId);
  const target = process.layout.session(host.userId, seed.workspaceId, seed.sessionId).dir;
  const stage = path.join(paths.dataDir('task-import'), 'staging', seed.sessionId);
  const resolver = process.pathResolver;
  const workspaceRoot = resolveRealPath(paths.dir, resolver);
  const requireContained = (candidate: string) => {
    if (!containsPath(workspaceRoot, resolveRealPath(candidate, resolver))) {
      throw new HostError(
        'IMPORT_UNSAFE_PATH',
        '导入目录超出工作区边界。请检查本机存储路径后重试。',
      );
    }
  };
  requireContained(stage);
  requireContained(target);
  if (!(await process.docs.exists(paths.manifest))) {
    throw new HostError('WORKSPACE_NOT_FOUND', '目标工作区不存在。请重新选择工作区并预览文件。');
  }
  await process.docs.runExclusive(
    path.join(paths.dataDir('task-import'), `${seed.sessionId}.lock`),
    async () => {
      const marker = await process.docs.read(markerKey(target));
      if (marker !== null) {
        if ((JSON.parse(marker) as { importId?: string }).importId === seed.importId) {
          return;
        }
        throw new HostError('IMPORT_CONFLICT', '目标任务已存在。请重新发起导入以创建独立副本。');
      }
      if (
        await stat(target).then(
          () => true,
          (error: NodeJS.ErrnoException) => {
            if (error.code === 'ENOENT') {
              return false;
            }
            throw error;
          },
        )
      ) {
        throw new HostError('IMPORT_CONFLICT', '目标任务已存在。请重新发起导入以创建独立副本。');
      }
      requireContained(stage);
      requireContained(target);
      await rm(stage, { recursive: true, force: true });
      try {
        signal?.throwIfAborted();
        const store = process.storage.createEventStore(stage);
        const log = openSessionLog({ store, sessionId: seed.sessionId });
        await log.append(seed.events);
        const stagedDir = path.join(stage, seed.sessionId);
        await process.docs.write(
          markerKey(stagedDir),
          JSON.stringify({ schemaVersion: 1, importId: seed.importId, evidence: seed.evidence }),
        );
        if (seed.title !== undefined) {
          await process.docs.write(
            path.join(stagedDir, 'task-metadata.json'),
            JSON.stringify({
              schemaVersion: 1,
              title: seed.title,
              revision: 1,
              updatedAt: Date.now(),
            }),
          );
        }
        const verifyStore = process.storage.createEventStore(stage);
        const restored = await openSessionLog({
          store: verifyStore,
          sessionId: seed.sessionId,
        }).records();
        if (JSON.stringify(restored.map((item) => item.value)) !== JSON.stringify(seed.events)) {
          throw new HostError(
            'IMPORT_VERIFY_FAILED',
            '导入内容校验失败，任务未发布。请保留原文件并重试。',
          );
        }
        signal?.throwIfAborted();
        if (await cancelled?.()) {
          throw new HostError('IMPORT_CANCELLED', '导入已取消，当前任务未发布。');
        }
        await mkdir(paths.sessions, { recursive: true });
        requireContained(target);
        await rename(stagedDir, target);
      } finally {
        requireContained(stage);
        await rm(stage, { recursive: true, force: true });
      }
    },
  );
}
