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
  readonly startCommit?: string;
  readonly allowNetwork?: boolean;
  /** 由召唤目录选中的档案标识；用于区分共用同一运行时配置的两位角色。 */
  readonly summoned?: string;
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
    (existing.taskId !== undefined && existing.taskId !== binding.taskId)
  );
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
    if (existing !== undefined && selectionChanged(existing, binding)) {
      throw new Error('会话已经绑定执行引擎和目录，不能替换。');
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
    };
    if (
      existing === undefined ||
      existing.taskId !== merged.taskId ||
      existing.instructions !== merged.instructions ||
      existing.summoned !== merged.summoned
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
