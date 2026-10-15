/**
 * 把转录滚到某个插件自己的那张键控卡（`conversation.reveal`，design §23.22）。锚点由平台按
 * (owner, key) 生成，因此一个插件只够得着自己的卡；找不到即 `false`（卡不在渲染窗口里或还没到）。
 */
import { activityAnchorOf } from '@/features/conversation/model/activity/activity-anchor.js';
import { navigateToDockTarget } from '@/features/conversation/ui/activity/dock-shell.js';

export function revealPluginCard(owner: string, key: string): boolean {
  return navigateToDockTarget(activityAnchorOf(owner, key)) !== 'missing';
}
