interface CodeTypographyTarget {
  updateOptions(options: { fontSize: number; fontFamily: string }): void;
}

/** 第三方编辑器不能直接消费CSS字号；原位同步偏好，保留模型、滚动和选区。 */
export function observeCodeTypography(target: CodeTypographyTarget): () => void {
  const root = document.documentElement;
  const sync = () => {
    const style = getComputedStyle(root);
    const size = Number.parseFloat(style.getPropertyValue('--code-size'));
    target.updateOptions({
      fontSize: Number.isFinite(size) && size > 0 ? size : 13,
      fontFamily: style.getPropertyValue('--font-mono').trim() || 'monospace',
    });
  };
  const observer = new MutationObserver(sync);
  observer.observe(root, { attributes: true, attributeFilter: ['style', 'class', 'data-scheme'] });
  sync();
  return () => observer.disconnect();
}
