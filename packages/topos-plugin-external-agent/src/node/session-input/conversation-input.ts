import path from 'node:path';
import { realpath, stat } from 'node:fs/promises';

import type { SessionContext } from '@topos/core';
import type { PluginSessionInputContext } from '@topos/plugin-node-api';

import { readExternalConfig } from '../../config.js';
import type { AgentAddress } from '../../conversation.js';
import type { ExternalSessionInputContext } from './context.js';
import {
  prepareExternalInputReferences,
  snapshotOf,
  type ExternalInputSnapshot,
} from './input-references.js';

export interface ConversationInput {
  readonly snapshot: ExternalInputSnapshot;
  readonly owner: SessionContext;
  readonly project: string;
  readonly address: AgentAddress;
}

/** 客户端在 `session.submit` 的附注里给本插件的执行目录；不是字符串就当没给。 */
function suppliedProject(context: PluginSessionInputContext): string | undefined {
  const fromState = context.input.state?.project;
  const fromAnnotation = context.input.annotation?.project;
  const value = typeof fromState === 'string' ? fromState : fromAnnotation;
  return typeof value === 'string' ? value.trim() : undefined;
}

/** 执行目录在提交确认前验证：不可用时给出可操作的错误，不把它留给后台执行。 */
export class ExternalProjectDirectoryError extends Error {
  readonly code = 'INVALID_PARAMS';

  constructor() {
    super('执行目录不可用。目录可能不存在或当前无法访问，请更正目录后重试。');
    this.name = 'ExternalProjectDirectoryError';
  }
}

/** 提交确认前验证，拒绝时由客户端提交失败路径恢复完整草稿。 */
export async function prepareConversationInput(
  host: ExternalSessionInputContext,
  context: PluginSessionInputContext,
  address: AgentAddress,
): Promise<ConversationInput> {
  if (context.input.preapproved) {
    throw new Error('自动提交不能使用直接 @ 授权，请通过外部任务委派入口执行。');
  }
  const profile = (await readExternalConfig(host.docs)).profiles.find(
    (item) => item.id === address.agent && item.enabled,
  );
  if (profile === undefined) {
    throw new Error('Agent 运行时不存在或已停用，请检查插件配置。');
  }
  const runtime = host.runtime();
  await runtime.ready;
  const owner = await runtime.openSession(context.session.workspaceId, context.session.sessionId);
  const supplied = suppliedProject(context);
  if (supplied && !path.isAbsolute(supplied)) {
    throw new Error('请输入绝对目录，或留空使用当前工作区目录。');
  }
  const project = await projectDirectory(supplied || owner.workspace.scope.root);
  const references = await prepareExternalInputReferences(owner, address.text, {
    userId: host.userId,
    files: host.files,
    transformInput: (text) => context.transformInput(text),
    previous: snapshotOf(context.input.state?.snapshot),
  });
  return {
    owner,
    project,
    address: { ...address, text: references.deliveredText },
    snapshot: references.snapshot,
  };
}

async function projectDirectory(directory: string): Promise<string> {
  try {
    const target = await realpath(directory);
    if ((await stat(target)).isDirectory()) {
      return target;
    }
  } catch {
    // 在提交确认前给出可操作的错误，不把目录失败留给后台执行。
  }
  throw new ExternalProjectDirectoryError();
}
