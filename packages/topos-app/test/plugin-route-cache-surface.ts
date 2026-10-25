/** 浏览器验收夹具：页面内计数与 DOM 节点用于证明返回时没有重新挂载。 */
export function mountPluginSurface(root: HTMLElement): () => void {
  document.documentElement.dataset.surfaceMounts = String(
    Number(document.documentElement.dataset.surfaceMounts ?? '0') + 1,
  );
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.cachedControl = '';
  button.textContent = '页面内操作';
  let count = 0;
  button.addEventListener('click', () => {
    count += 1;
    button.dataset.count = String(count);
  });
  root.append(button);
  return () => {
    document.documentElement.dataset.surfaceDisposals = String(
      Number(document.documentElement.dataset.surfaceDisposals ?? '0') + 1,
    );
  };
}
