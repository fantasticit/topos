import {
  isReadingExpansion,
  resumeContentFollow,
  watchReadingExpansion,
} from '@/features/conversation/ui/transcript/scroll-reading-anchor.js';
import { isPinnedToBottom } from '../../model/transcript/scroll-pin.js';

export function pinToBottom(el: HTMLElement): void {
  resumeContentFollow(el);
  el.scrollTop = Math.max(0, el.scrollHeight - el.clientHeight);
}

/** 贴底时内容变高就跟着滚；人已经往上翻则不动。 */
export function followPinned(el: HTMLElement, wasPinned: boolean): boolean {
  if (wasPinned && !isReadingExpansion(el)) {
    pinToBottom(el);
  }
  return isPinnedToBottom(el);
}

/**
 * 盯住这一格滚动容器。
 *
 * **已知口子：这里的 `pinned` 与调用方自己那份是两份状态。** `follow` 用的是本闭包里
 * 的那一份，而调用方（`ScrollToLatest`）在「回到底部」时只写得到它自己的 `pinnedRef`。
 * 两份靠"设 `scrollTop` 会派发一次 scroll 事件、`emit` 把闭包这份改回来"自愈，而这
 * 依赖 scroll 事件早于下一次内容增高抵达。真轮到 `follow` 先跑的那一帧，它会按旧的
 * `false` 判断"人在看历史"而不跟。
 *
 * 这是**既有形态**（那颗按钮的 `onClick` 一直是这么写的），不是「回到底部」这一路引入
 * 的；但那一路给它加了一条新的触发时机。要修就得让 pinned 只有一份真相（把当前值改成
 * 由外部 getter 提供），那会牵动按钮、跟随与跳转三处，单独一次改动做。
 *
 * **爆炸半径有限**：`stickKey` 那条路读的是调用方的 `pinnedRef`，而跳转写得到它，所以
 * 「跳完之后模型继续输出还跟不跟」是对的（有用例守着）。真正落在这个窗口里的只剩
 * **不抬 `stickKey` 的内容增高**——图片加载完撑高一段之类。
 */
export function watchPinned(pane: HTMLElement, onChange: (pinned: boolean) => void): () => void {
  const stopReading = watchReadingExpansion(pane);
  let pinned = isPinnedToBottom(pane);
  const emit = (): void => {
    pinned = isPinnedToBottom(pane);
    onChange(pinned);
  };
  const follow = (): void => {
    pinned = followPinned(pane, pinned);
    onChange(pinned);
  };
  emit();
  pane.addEventListener('scroll', emit, { passive: true });
  const Observer = globalThis.ResizeObserver;
  if (typeof Observer !== 'function') {
    return () => {
      stopReading();
      pane.removeEventListener('scroll', emit);
    };
  }
  const observer = new Observer(follow);
  observer.observe(pane);
  const child = pane.firstElementChild;
  if (child !== null) {
    observer.observe(child);
  }
  return () => {
    stopReading();
    pane.removeEventListener('scroll', emit);
    observer.disconnect();
  };
}
