import { revealDelta, stepActive, type SlashPick } from '../model/slash-picker.js';

export function revealInView(panel: HTMLElement, row: HTMLElement): void {
  panel.scrollTop += revealDelta(panel.getBoundingClientRect(), row.getBoundingClientRect());
}

/**
 * `/` 清单开着时，一次按键该不该被它接走。**接走了就返回 `true`**，调用方据此
 * 不再把这一下当成普通输入。
 *
 * 从 `AppComposer.tsx` 搬过来（那份文件到了有效行上限）。它本来就该在这儿：
 * 上下键走的是 `stepActive`，而那一位就在本文件里——判断与步进分在两处，某天改了
 * 环绕规则只会改到其中一个。
 *
 * 三条边界都是实打实的：**清单没开就一概不接**（否则回车再也发不出消息）；
 * **Shift+Enter 不接**（那是换行）；**高亮指向空位时不接**（清单刚被过滤空，
 * 此时吞掉回车等于让输入框卡死）。
 */
export function handleSlashKey(
  event: KeyboardEvent,
  listing: boolean,
  picks: readonly SlashPick[],
  active: number,
  setActive: (index: number) => void,
  pick: (item: SlashPick) => void,
): boolean {
  if (!listing) {
    return false;
  }
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    setActive(stepActive(active, picks.length, event.key === 'ArrowDown' ? 1 : -1));
    return true;
  }
  if (event.key !== 'Enter' || event.shiftKey) {
    return false;
  }
  const item = picks[active];
  if (item === undefined) {
    return false;
  }
  event.preventDefault();
  pick(item);
  return true;
}
