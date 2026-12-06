import {
  isReadingExpansion,
  resumeContentFollow,
  watchReadingExpansion,
} from '@/features/conversation/ui/transcript/scroll-reading-anchor.js';
import {
  attachFollowIntent,
  isFollowing,
  setFollowing,
  subscribeFollowing,
} from '@/features/conversation/ui/transcript/scroll-follow.js';

/** 显式回到最新：贴底并恢复跟随。 */
export function pinToBottom(el: HTMLElement): void {
  resumeContentFollow(el);
  el.scrollTop = Math.max(0, el.scrollHeight - el.clientHeight);
  setFollowing(el, true);
}

/** 跟随中内容变高就跟着滚；用户已表达往上看的意图则不动。 */
export function followPinned(el: HTMLElement): void {
  if (isFollowing(el) && !isReadingExpansion(el)) {
    el.scrollTop = Math.max(0, el.scrollHeight - el.clientHeight);
  }
}

/** 尺寸观察与主动定位共享同一个跟随状态（`scroll-follow.ts`），不依赖 scroll 事件的派发顺序。 */
export function watchPinned(pane: HTMLElement, onChange: (pinned: boolean) => void): () => void {
  const stopReading = watchReadingExpansion(pane);
  const stopIntent = attachFollowIntent(pane);
  const stopSubscribe = subscribeFollowing(pane, onChange);
  onChange(isFollowing(pane));
  const follow = (): void => {
    followPinned(pane);
  };
  const Observer = globalThis.ResizeObserver;
  const observer = typeof Observer === 'function' ? new Observer(follow) : null;
  observer?.observe(pane);
  const child = pane.firstElementChild;
  if (child !== null) {
    observer?.observe(child);
  }
  return () => {
    stopReading();
    stopIntent();
    stopSubscribe();
    observer?.disconnect();
  };
}
