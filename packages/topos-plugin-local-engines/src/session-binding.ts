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
  /** 这一句选的推理强度（程序自报的档名之一）；缺省即程序默认。与档位一样每句可变。 */
  readonly effort?: string;
}
/** 按轮执行时暂时没在用的那个引擎：它的执行者、模型与任务（续接原生会话用）原样留着。 */
export interface ExternalEngineSlot {
  readonly agent: string;
  readonly engineModel: ExternalEngineModel;
  readonly taskId?: string;
}

export interface ExternalSessionBinding extends ExternalSessionSelection {
  readonly userId: string;
  readonly engine: 'external';
  readonly workspaceId: string;
  readonly sessionId: string;
  readonly taskId?: string;
  /**
   * 见 {@link ExternalEngineModel}：**最近一轮**用的引擎。补记任务标识的写入方可以不带，不会冲掉
   * 已有的这一格。
   */
  readonly engineModel?: ExternalEngineModel;
  /**
   * 按轮执行（会话 × 引擎）：同一条会话里用过、但最近一轮不是它的那些引擎，按引擎标识各留一格。
   * 旧文档没有这一格即只用过顶层那一个引擎，读出来就是现行形状，不用另行迁移。
   */
  readonly engines?: Readonly<Record<string, ExternalEngineSlot>>;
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
    if (stashedTask(existing, binding.taskId)) {
      // 补记的是一个暂时没在用的引擎的任务：它的那一格已经记着，不改最近一轮的引擎。
      return;
    }
    if (existing !== undefined && selectionChanged(existing, binding)) {
      throw new Error(BINDING_NOT_REPLACEABLE);
    }
    // 从零拼绑定的写入方（`service.ts`）不认识这一格，不能把引擎、模型与档位冲掉。
    const merged = {
      ...binding,
      ...(binding.engineModel === undefined && existing?.engineModel !== undefined
        ? { engineModel: existing.engineModel }
        : {}),
      ...(binding.engines === undefined && existing?.engines !== undefined
        ? { engines: existing.engines }
        : {}),
    };
    if (
      existing === undefined ||
      existing.taskId !== merged.taskId ||
      existing.engineModel?.permission !== merged.engineModel?.permission ||
      existing.engineModel?.effort !== merged.engineModel?.effort
    ) {
      await docs.write(key(binding.sessionId, binding), JSON.stringify(merged));
    }
  });
}

function stashedTask(existing: ExternalSessionBinding | undefined, taskId: string | undefined) {
  return (
    taskId !== undefined &&
    existing?.taskId !== taskId &&
    Object.values(existing?.engines ?? {}).some((slot) => slot.taskId === taskId)
  );
}

/**
 * 按轮执行：这一轮换用 `next` 这个引擎（或同一引擎换模型）。最近一轮的引擎连同它的任务收进
 * `engines`，`next` 的引擎若用过就把它的任务取回来续接原生会话；同一引擎换模型留在原任务上。
 * 只对模型优先绑定成立（顶层有 `engineModel`），否则按不可替换拒收。
 */
export async function activateEngine(
  docs: DocStore,
  binding: ExternalSessionBinding,
  next: { readonly agent: string; readonly engineModel: ExternalEngineModel },
): Promise<ExternalSessionBinding> {
  if (docs.runExclusive === undefined) {
    throw new Error('会话绑定需要互斥存储。');
  }
  return docs.runExclusive(key(binding.sessionId, binding), async () => {
    const existing = (await readExternalBinding(docs, binding.sessionId, binding)) ?? binding;
    const current = existing.engineModel;
    if (current === undefined) {
      throw new Error(BINDING_NOT_REPLACEABLE);
    }
    const engines = { ...existing.engines };
    let taskId = existing.taskId;
    if (current.engineId !== next.engineModel.engineId) {
      engines[current.engineId] = {
        agent: existing.agent,
        engineModel: current,
        ...(existing.taskId === undefined ? {} : { taskId: existing.taskId }),
      };
      taskId = engines[next.engineModel.engineId]?.taskId;
      delete engines[next.engineModel.engineId];
    }
    const activated: { -readonly [K in keyof ExternalSessionBinding]: ExternalSessionBinding[K] } =
      { ...existing, agent: next.agent, engineModel: next.engineModel, engines };
    // 换到没用过的引擎即还没有任务：下一句开新任务，不沿用上一个引擎的。
    if (taskId === undefined) {
      delete activated.taskId;
    } else {
      activated.taskId = taskId;
    }
    await docs.write(key(binding.sessionId, binding), JSON.stringify(activated));
    return activated;
  }) as Promise<ExternalSessionBinding>;
}
