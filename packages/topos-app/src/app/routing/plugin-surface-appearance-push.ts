import { SURFACE_PROPERTIES, type SurfaceAppearancePush } from '@topos/plugin-contract';

/** 已连接的隔离界面随宿主文档根节点更新外观；关闭端口时一并撤销观察。 */
export function pushSurfaceAppearance(
  port: MessagePort,
  root: HTMLElement,
  onPush: (revision: number) => void,
): () => void {
  let last = '';
  let revision = 0;
  const push = () => {
    const scheme = root.dataset['scheme'] === 'dark' ? 'dark' : 'light';
    const backgroundImage = root.dataset['bgImage'] === 'on' ? 'on' : 'off';
    const controlStyle = root.dataset['controlStyle'] === 'illustrated' ? 'illustrated' : 'default';
    const motion = root.dataset['motion'] === 'reduce' ? 'reduce' : 'system';
    const style = getComputedStyle(root);
    const surfaces = Object.fromEntries(
      SURFACE_PROPERTIES.map((name) => [name, style.getPropertyValue(name).trim()]),
    );
    const next = `${scheme}:${backgroundImage}:${controlStyle}:${motion}:${JSON.stringify(surfaces)}`;
    if (next === last) {
      return;
    }
    last = next;
    revision += 1;
    onPush(revision);
    const message: SurfaceAppearancePush = {
      kind: 'topos.surface.appearance',
      scheme,
      backgroundImage,
      controlStyle,
      motion,
      surfaces,
      revision,
    };
    port.postMessage(message);
  };
  const observer = new MutationObserver(push);
  observer.observe(root, {
    attributes: true,
    attributeFilter: [
      'data-scheme',
      'data-bg-image',
      'data-control-style',
      'data-motion',
      'style',
      'data-reduced-transparency',
    ],
  });
  const view = root.ownerDocument.defaultView;
  const reductions =
    typeof view?.matchMedia === 'function'
      ? [
          '(prefers-reduced-transparency: reduce)',
          '(prefers-contrast: more)',
          '(forced-colors: active)',
        ].map((query) => view.matchMedia(query))
      : [];
  for (const media of reductions) {
    media.addEventListener('change', push);
  }
  push();
  return () => {
    observer.disconnect();
    for (const media of reductions) {
      media.removeEventListener('change', push);
    }
  };
}
