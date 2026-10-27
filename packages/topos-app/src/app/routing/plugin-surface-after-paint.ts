/** 两次绘制回调之间至少经过一次实际绘制，才可把首显视为已经发生。 */
export function afterFirstPaint(callback: () => void): () => void {
  if (typeof requestAnimationFrame !== 'function') {
    // jsdom 等无绘制环境只用于逻辑回归；真实 webview 始终走绘制帧。
    const timer = setTimeout(callback, 0);
    return () => clearTimeout(timer);
  }
  let second = 0;
  const first = requestAnimationFrame(() => {
    second = requestAnimationFrame(callback);
  });
  return () => {
    cancelAnimationFrame(first);
    if (second !== 0) {
      cancelAnimationFrame(second);
    }
  };
}
