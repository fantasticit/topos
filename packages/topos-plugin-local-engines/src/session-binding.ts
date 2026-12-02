import type { DocStore } from '@topos/core';
import type { SessionEnginePermission } from '@topos/plugin-contract';
import { requiredText } from './config.js';
import { scopeKey, workspacePrefix, type ExternalScope } from './scope.js';

export interface ExternalSessionSelection {
  /** 执行者的合成档案标识（`engine/engines.ts` 的 `engineProfile`）。 */
  readonly agent: string;
  readonly project: string;
}

/**
 * **模型优先绑定**（用户在模型菜单里选了本插件的引擎行）：引擎与模型一经绑定不可替换，档位每句
 * 可变（写回这里，供重启后沿用）。
 */
export interface ExternalEngineModel {
  readonly engineId: string;
  /** 平台交来的不透明行引用，原样投回会话展示。 */
  readonly ref: string;
  readonly model: string;
  readonly permission: SessionEnginePermission;
}
export interface ExternalSessionBinding extends ExternalSessionSelection {
  readonly userId: string;
  readonly engine: 'external';
  readonly workspaceId: string;
  readonly sessionId: string;
  readonly taskId?: string;
  /** 见 {@link ExternalEngineModel}。补记任务标识的写入方可以不带，不会冲掉已有的这一格。 */
  readonly engineModel?: ExternalEngineModel;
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
function selectionChanged(
  existing: ExternalSessionBinding,
  binding: ExternalSessionBinding,
): boolean {
  return (
    existing.agent !== binding.agent ||
    existing.project !== binding.project ||
    existing.workspaceId !== binding.workspaceId ||
    (existing.taskId !== undefined && existing.taskId !== binding.taskId) ||
    engineModelChanged(existing.engineModel, binding.engineModel)
  );
}

/** 引擎与模型不可替换；档位可变。没带这一格的写入方（例如补记任务标识）不算替换。 */
function engineModelChanged(
  existing: ExternalEngineModel | undefined,
  next: ExternalEngineModel | undefined,
): boolean {
  if (next === undefined) {
    return false;
  }
  return (
    existing === undefined ||
    existing.engineId !== next.engineId ||
    existing.model !== next.model ||
    existing.ref !== next.ref
  );
}

/** 已绑定的会话换引擎、模型或目录：一律拒（换引擎要新会话）。 */
export const BINDING_NOT_REPLACEABLE = '会话已经绑定执行引擎和目录，不能替换。';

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
    if (existing !== undefined && selectionChanged(existing, binding)) {
      throw new Error(BINDING_NOT_REPLACEABLE);
    }
    // 从零拼绑定的写入方（`service.ts`）不认识这一格，不能把引擎、模型与档位冲掉。
    const merged = {
      ...binding,
      ...(binding.engineModel === undefined && existing?.engineModel !== undefined
        ? { engineModel: existing.engineModel }
        : {}),
    };
    if (
      existing === undefined ||
      existing.taskId !== merged.taskId ||
      existing.engineModel?.permission !== merged.engineModel?.permission
    ) {
      await docs.write(key(binding.sessionId, binding), JSON.stringify(merged));
    }
  });
}
