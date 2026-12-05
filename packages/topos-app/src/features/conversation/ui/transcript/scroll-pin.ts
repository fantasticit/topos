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

/** 尺寸观察、帧跟随与主动定位共享当前贴底状态，不依赖 scroll 事件的派发顺序。 */
export function watchPinned(
  pane: HTMLElement,
  onChange: (pinned: boolean) => void,
  readPinned: () => boolean,
): () => void {
  const stopReading = watchReadingExpansion(pane);
  const emit = (): void => {
    onChange(isPinnedToBottom(pane));
  };
  const follow = (): void => {
    onChange(followPinned(pane, readPinned()));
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
