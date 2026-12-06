/**
 * 输入框「附加目录」（E8 / U16）读写的 control：挂在用户作用域，按 `{ workspaceId, sessionId? }`
 * 读写这条会话（或新任务草稿）的清单，答 `{ dirs: [{ path, available }] }`。
 *
 * 加目录时这条会话已绑定引擎就按它的工作区根排除工作区本身及其子目录；草稿在收进会话时、以及每轮
 * 派发时再排除一次（`extra-dirs.ts`）。
 */
import type { DocStore } from '@topos/core';
import { ControlError } from '@topos/core/plugin-control';
import { controlContribution } from '@topos/plugin-node-api';

import {
  addExtraDir,
  extraDirEntries,
  readExtraDirs,
  removeExtraDir,
  type ExtraDirsScope,
} from '../extra-dirs.js';
import { readExternalBinding } from '../session-binding.js';

export const EXTRA_DIRS_METHODS = Object.freeze([
  'local-engines.extra-dirs.list',
  'local-engines.extra-dirs.add',
  'local-engines.extra-dirs.remove',
] as const);

export interface ExtraDirsAccess {
  readonly docs: DocStore;
  readonly userId: string;
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

function scopeOf(access: ExtraDirsAccess, params: Readonly<Record<string, unknown>>) {
  const workspaceId = text(params.workspaceId);
  if (workspaceId === undefined || (params.sessionId !== undefined && !text(params.sessionId))) {
    throw new ControlError('INVALID_PARAMS', '附加目录缺少工作区。');
  }
  const sessionId = text(params.sessionId);
  return {
    userId: access.userId,
    workspaceId,
    ...(sessionId === undefined ? {} : { sessionId }),
  } satisfies ExtraDirsScope;
}

async function workspaceRootOf(access: ExtraDirsAccess, scope: ExtraDirsScope) {
  if (scope.sessionId === undefined) {
    return undefined;
  }
  try {
    return (await readExternalBinding(access.docs, scope.sessionId, scope))?.project;
  } catch {
    return undefined;
  }
}

async function act(
  access: ExtraDirsAccess,
  method: string,
  params: Readonly<Record<string, unknown>>,
): Promise<string[]> {
  const scope = scopeOf(access, params);
  if (method === 'local-engines.extra-dirs.add') {
    return addExtraDir(access.docs, scope, params.path, await workspaceRootOf(access, scope));
  }
  if (method === 'local-engines.extra-dirs.remove') {
    return removeExtraDir(access.docs, scope, params.path);
  }
  return readExtraDirs(access.docs, scope);
}

export function createExtraDirsControl(accessFor: (userId: string) => ExtraDirsAccess | undefined) {
  return controlContribution(
    EXTRA_DIRS_METHODS,
    async (context, method, params) => {
      const scope = context.userScope;
      if (scope === undefined) {
        throw new Error('附加目录读写缺少用户作用域。');
      }
      const access = accessFor(scope.assertActive().id);
      if (access === undefined) {
        throw new ControlError('PLUGIN_RUNTIME_UNAVAILABLE', '本机编程助手尚未就绪。');
      }
      return { dirs: await extraDirEntries(await act(access, method, params)) };
    },
    { dataScope: 'user' },
  );
}
