import type { DocStore } from '@topos/core';
import type { SessionEnginePermission } from '@topos/plugin-contract';
import { requiredText } from './config.js';
import { scopeKey, workspacePrefix, type ExternalScope } from './scope.js';

export interface ExternalSessionSelection {
  readonly agent: string;
  readonly project: string;
}

/**
 * **模型优先绑定**（用户在模型菜单里选了本插件的引擎行）：引擎与模型一经绑定不可替换，档位每句
 * 可变（写回这里，供命令行与重启后沿用）。召唤与同伴建的绑定没有这一格。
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
  readonly startCommit?: string;
  readonly allowNetwork?: boolean;
  /** 由召唤目录选中的档案标识；用于区分共用同一运行时配置的两位角色。 */
  readonly summoned?: string;
  /** 见 {@link ExternalEngineModel}；只有模型优先绑定才有。 */
  readonly engineModel?: ExternalEngineModel;
  /**
   * **这条绑定要求那个运行时按什么来干活**，随任务正文一起送过去。
   *
   * ## 为什么它必须落在绑定上
   *
   * 外部运行时是**另一个进程**：本仓的系统提示词、专家正文、工具面一个字都进不去它的
   * 上下文。于是"这一位是谁、要按什么规矩做事"只有一条通道——**写进交给它的那段正文**。
   * 不写的后果不是它表现得差一点，而是它**根本不是那一位**：同一个 `claude -p` 收到
   * 一句裸任务，谁召唤的都一样。
   *
   * ## 为什么不在提交时现拼
   *
   * 拼在提交点等于每次都要有人记得拼一次，而漏掉不报错。落在绑定上之后，
   * 「这条会话送出去的正文长什么样」只有一份定义，且它跟着绑定一起落盘——
   * 会话日志里那条 `topos.external-agent.binding` 记的正是这份字节，
   * 「模型可见即已记录」因此成立，不必在投影时把它拼回去。
   *
   * 留空即不写这个键：一段空前缀与"没有前缀"在收件那一侧是同一件事，
   * 而写一个空串会在正文头上留下两个空行。
   */
  readonly instructions?: string;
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
    (binding.startCommit !== undefined && existing.startCommit !== binding.startCommit) ||
    (binding.allowNetwork !== undefined && existing.allowNetwork !== binding.allowNetwork) ||
    (existing.summoned !== undefined &&
      binding.summoned !== undefined &&
      existing.summoned !== binding.summoned) ||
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
    /*
     * **补记一个任务标识不许把行为指令冲掉。**
     *
     * 这份文档有三个写入方，而只有召唤那一路知道 {@link ExternalSessionBinding.instructions}
     * 存在：`direct.ts` 用 `{ ...binding, taskId }` 原样带过（它先读了一遍），
     * `service.ts` 那一处却是**从零拼一份**——它只知道引擎、目录与任务标识。
     * 实测：召唤时写好的指令，在第一条任务的第一个日志事件上就被那一处覆盖没了。
     *
     * 补在这里而不是让那一处也去读一遍：这份文档只有一个主人，保证写在主人身上，
     * 下一个写入方不必记得这条规矩。**显式清空仍然做得到**——召唤那一路换人时
     * 先 {@link clearExternalBinding} 再绑，那时 `existing` 本身就不在了。
     */
    const merged = {
      ...binding,
      ...(existing?.startCommit === undefined ? {} : { startCommit: existing.startCommit }),
      ...(existing?.allowNetwork ? { allowNetwork: true } : {}),
      ...(binding.instructions === undefined && existing?.instructions !== undefined
        ? { instructions: existing.instructions }
        : {}),
      ...(binding.summoned === undefined && existing?.summoned !== undefined
        ? { summoned: existing.summoned }
        : {}),
      // 从零拼绑定的写入方（`service.ts`）不认识这一格，不能把引擎、模型与档位冲掉。
      ...(binding.engineModel === undefined && existing?.engineModel !== undefined
        ? { engineModel: existing.engineModel }
        : {}),
    };
    if (
      existing === undefined ||
      existing.taskId !== merged.taskId ||
      existing.instructions !== merged.instructions ||
      existing.summoned !== merged.summoned ||
      existing.engineModel?.permission !== merged.engineModel?.permission
    ) {
      await docs.write(key(binding.sessionId, binding), JSON.stringify(merged));
    }
  });
}

/**
 * 解除这条会话的绑定。**本就没绑过返回 `false`，不抛**——与 `DocStore.delete` 同构：
 * 「没有」是正常状态。
 *
 * ## 为什么解绑是一个独立的动作，而不是"绑到别的东西上"
 *
 * {@link bindExternalSession} 明令拒绝替换（换引擎、换目录都要新会话）。而取消召唤
 * 不是换引擎，是**这条会话回到主模型**——它必须表达得出来，否则用户点了"取消召唤"
 * 之后每一句仍旧送去那个外部进程，而界面上那枚芯片已经不在了。
 *
 * **一起丢掉的还有 `taskId`。** 那是故意的：外部那一侧的会话续接靠它，留着它等于
 * 下一次召唤会接进上一位的上下文里去。在飞的任务由调用方负责停，这里只管账。
 */
export async function clearExternalBinding(
  docs: DocStore,
  sessionId: string,
  scope: ExternalScope | undefined,
): Promise<boolean> {
  if (scope === undefined) {
    return false;
  }
  return docs.delete(key(sessionId, scope));
}
