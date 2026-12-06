import type { UiSession } from './session.js';

/**
 * 侧栏「已置顶」组（U19）：用户自己置顶的在前，插件经会话呈现下发的固定项在后
 * （两者合并显示，用户置顶优先）；组内各自保持传入的顺序。其余任务原样留给分组。
 */
export function splitPinnedSessions(
  sessions: readonly UiSession[],
  userPinned: (session: UiSession) => boolean,
): { readonly pinned: readonly UiSession[]; readonly rest: readonly UiSession[] } {
  const mine: UiSession[] = [];
  const fixed: UiSession[] = [];
  const rest: UiSession[] = [];
  for (const session of sessions) {
    if (userPinned(session)) {
      mine.push(session);
    } else if (session.presentation?.pinned === true) {
      fixed.push(session);
    } else {
      rest.push(session);
    }
  }
  return { pinned: [...mine, ...fixed], rest };
}
