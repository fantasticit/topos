import type { SurfaceAppearancePush } from '@topos/plugin-contract';

/** 已连接的隔离界面随宿主文档根节点更新外观；关闭端口时一并撤销观察。 */
export function pushSurfaceAppearance(port: MessagePort, root: HTMLElement): () => void {
  let last = '';
  const push = () => {
    const scheme = root.dataset['scheme'] === 'dark' ? 'dark' : 'light';
    const backgroundImage = root.dataset['bgImage'] === 'on' ? 'on' : 'off';
    const next = `${scheme}:${backgroundImage}`;
    if (next === last) {
      return;
    }
    last = next;
    const message: SurfaceAppearancePush = {
      kind: 'topos.surface.appearance',
      scheme,
      backgroundImage,
    };
    port.postMessage(message);
  };
  const observer = new MutationObserver(push);
  observer.observe(root, {
    attributes: true,
    attributeFilter: ['data-scheme', 'data-bg-image'],
  });
  push();
  return () => observer.disconnect();
}
