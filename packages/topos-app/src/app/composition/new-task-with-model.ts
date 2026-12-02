import { createLiveSession } from '@/app/composition/app-flows.js';
import { rememberTaskModel } from '@/features/models/application/index.js';
import type { ModelSelection } from '@topos/ui/features/models/model/model-selection.js';

/**
 * 另开一条会话、选中给定模型并把输入带过去（P1-c）。
 *
 * 用在会话归属不转让的地方：已有对话的会话里选了整会话引擎行，或引擎会话里换到别的模型。
 * 与「预填」同一类专用入口：明确新建，不复用空会话；没建成就什么都不记、不预填，
 * 由调用方把草稿放回原会话。
 */
export async function openNewTaskWithModel(
  selection: ModelSelection,
  draft: string,
  ...args: Parameters<typeof createLiveSession>
): Promise<boolean> {
  const [bridge, workspaceId, , dispatch] = args;
  const sessionId = await createLiveSession(...args);
  if (sessionId === null || bridge === undefined) {
    return false;
  }
  rememberTaskModel(bridge, workspaceId, sessionId, selection);
  if (draft !== '') {
    dispatch({ type: 'compose-prompt', text: draft });
  }
  return true;
}
