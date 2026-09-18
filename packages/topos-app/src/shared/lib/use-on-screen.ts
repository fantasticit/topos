import { useEffect, useState, type RefObject } from 'react';

/**
 * **这一块此刻在不在视野里。**
 *
 * 用来把"到了再取"这件事写成一个条件：一轮对话可能产出几十张图，而一条横向轨上
 * 同时看得见的只有三四张——把没滚到的那些也一并去宿主取缩略图，买到的只有一次
 * 几十兆的解码与传输，而用户一张都没看。
 *
 * **拿不到 `IntersectionObserver` 时恒为真。** 这是有意的两用：jsdom 里没有这个 API
 * （用例不该因为看不见而取不到图），而真实环境里万一没有，宁可多取也不要让用户
 * 对着一排永远不加载的骨架——**降级的方向是"照旧能用"，不是"什么都不做"**。
 *
 * `margin` 让它提前一屏开始取：等滚到眼前才发请求，用户看到的仍是骨架。
 */
export function useOnScreen(ref: RefObject<Element | null>, margin = '256px'): boolean {
  const [seen, setSeen] = useState(() => typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    const node = ref.current;
    if (seen || node === null || typeof IntersectionObserver === 'undefined') {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          // 看见过就不再退回去：图已经在手上了，滚出视野再丢掉只会让回滚时又白闪一次。
          setSeen(true);
          observer.disconnect();
        }
      },
      { rootMargin: margin },
    );
    observer.observe(node);
    return () => {
      observer.disconnect();
    };
  }, [ref, seen, margin]);
  return seen;
}
