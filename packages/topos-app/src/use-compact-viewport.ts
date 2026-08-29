import { useEffect, useState } from 'react';

export const COMPACT_VIEWPORT_MAX = 760;

export function isCompactViewport(width: number): boolean {
  return width <= COMPACT_VIEWPORT_MAX;
}

/**
 * 应用壳的窄屏判定。
 *
 * 不能只靠 CSS 把侧栏压窄：侧栏正文仍会按“展开”状态渲染，结果是内容被裁掉、按钮语义
 * 也与屏幕上看到的不一致。这里让 React 与 CSS 共享同一条断点，窗口缩放后实时更新。
 */
export function useCompactViewport(): boolean {
  const [compact, setCompact] = useState(() => isCompactViewport(window.innerWidth));
  useEffect(() => {
    const update = () => setCompact(isCompactViewport(window.innerWidth));
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);
  return compact;
}
