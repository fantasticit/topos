import type { DocStore } from '@topos/core';
import { requiredText } from './config.js';
import { scopeKey, workspacePrefix, type ExternalScope } from './scope.js';

export interface ExternalSessionSelection {
  readonly agent: string;
  readonly project: string;
}
export interface ExternalSessionBinding extends ExternalSessionSelection {
  readonly userId: string;
  readonly engine: 'external';
  readonly workspaceId: string;
  readonly sessionId: string;
  readonly taskId?: string;
}

function key(sessionId: string, scope: ExternalScope): string {
  return `${workspacePrefix(scope)}/sessions/${scopeKey(sessionId)}.json`;
}
export async function readExternalBinding(
  docs: DocStore,
  sessionId: string,
  scope: ExternalScope | undefined,
): Promise<ExternalSessionBinding | undefined> {
  if (scope === undefined) {
    return undefined;
  }
  const raw = await docs.read(key(sessionId, scope));
  if (raw === null) {
    return undefined;
  }
  const binding = JSON.parse(raw) as ExternalSessionBinding;
  if (
    binding.engine !== 'external' ||
    binding.userId !== scope.userId ||
    binding.workspaceId !== scope.workspaceId ||
    binding.sessionId !== sessionId
  ) {
    throw new Error('外部会话绑定的作用域不匹配，已拒绝恢复。');
  }
  return binding;
}
export async function bindExternalSession(
  docs: DocStore,
  binding: ExternalSessionBinding,
): Promise<void> {
  requiredText(binding.agent, 'Agent 档案');
  requiredText(binding.project, '项目目录');
  if (docs.runExclusive === undefined) {
    throw new Error('会话绑定需要互斥存储。');
  }
  await docs.runExclusive(key(binding.sessionId, binding), async () => {
    const existing = await readExternalBinding(docs, binding.sessionId, binding);
    if (
      existing !== undefined &&
      (existing.agent !== binding.agent ||
        existing.project !== binding.project ||
        existing.workspaceId !== binding.workspaceId ||
        (existing.taskId !== undefined && existing.taskId !== binding.taskId))
    ) {
      throw new Error('会话已经绑定执行引擎和目录，不能替换。');
    }
    if (existing === undefined || existing.taskId !== binding.taskId) {
      await docs.write(key(binding.sessionId, binding), JSON.stringify(binding));
    }
  });
}
