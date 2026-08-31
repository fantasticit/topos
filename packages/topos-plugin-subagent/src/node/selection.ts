import {
  assertSafePathSegment,
  openSessionLog,
  writeSessionAssetSelection,
  type WorkspaceContext,
} from '@topos/core';
import type { SummonRef } from '@topos/core/protocol';

export const SUMMON_SELECTED_EVENT = 'summon.selected';

/** 先审计后更新选择；写入失败时不把未落盘的选择报告为成功。 */
export async function applyAssetSelection(
  workspace: WorkspaceContext,
  sessionId: string,
  selected: SummonRef | undefined,
): Promise<void> {
  assertSafePathSegment(sessionId, 'sessionId');
  const log = openSessionLog({ store: workspace.events, sessionId });
  await log.append([
    { type: 'extension', extType: SUMMON_SELECTED_EVENT, payload: { summoned: selected ?? null } },
  ]);
  await writeSessionAssetSelection(workspace, sessionId, selected);
}
