/**
 * 此刻是否要减少动态效果：用户在外观里选了「减少」（根元素 `data-motion`），或系统开着
 * 「减少动态效果」。两处任一成立即成立，与 `tokens.css` 的「用户偏好」一节同一判据。
 *
 * 只在动作发生那一刻读一次（滚动用平滑还是直接定位），不订阅变化。
 */
export function motionReduced(): boolean {
  if (typeof document !== 'undefined' && document.documentElement.dataset.motion === 'reduce') {
    return true;
  }
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}
