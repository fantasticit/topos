import type { SkillCatalogService } from '@/features/skill-catalog/model/skill-catalog-service.js';
import type { SummonRef } from '@topos/core/protocol';

/**
 * 会话是在第一次发送时才建出来的，而「这次带谁」是在那之前选的。会话一出现就把它
 * 落下去——**不落的话，用户选了而运行时一切照旧，且没有任何一处报错。**
 *
 * 三态与团队那一路一字不差：`undefined` = 没选过（一个字都不发）、`null` = 显式取消
 * （要落，它得压过会话上次带着的那位）、一个引用 = 召唤他。
 */
export async function flushPendingSummon(input: {
  readonly service: SkillCatalogService | undefined;
  readonly workspaceId: string;
  readonly sessionId: string | null;
  readonly chosen: SummonRef | null | undefined;
}): Promise<void> {
  const { service, sessionId, chosen } = input;
  if (service === undefined || sessionId === null || chosen === undefined) {
    return;
  }
  const scope = { sessionId, workspaceId: input.workspaceId };
  if (chosen === null) {
    await service.clearSummon(scope);
    return;
  }
  await service.selectSummon({ ...scope, ref: chosen });
}
