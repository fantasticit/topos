import {
  SURFACE_PROPERTIES,
  type SurfaceColors,
  type SurfaceAppearancePush,
} from '@topos/plugin-contract';

/**
 * 已连接的隔离界面随宿主文档根节点更新外观；关闭端口时一并撤销观察。
 *
 * 表面颜色在 `colorsAt` 给出的承载节点上解析（缺省为根节点）：承载层可以就地改写表面角色
 * （例如主区域里的页面把 `--surface-page` 让给主区域底色），隔离文档拿到的与嵌入式界面一致。
 */
export function pushSurfaceAppearance(
  port: MessagePort,
  root: HTMLElement,
  onPush: (revision: number) => void,
  colorsAt: () => HTMLElement | null | undefined = () => root,
): () => void {
  let last = '';
  let revision = 0;
  const push = () => {
    const scheme = root.dataset['scheme'] === 'dark' ? 'dark' : 'light';
    const backgroundImage = root.dataset['bgImage'] === 'on' ? 'on' : 'off';
    const controlStyle = root.dataset['controlStyle'] === 'illustrated' ? 'illustrated' : 'default';
    const motion = root.dataset['motion'] === 'reduce' ? 'reduce' : 'system';
    const surfaces = resolvedSurfaceColors(colorsAt() ?? root);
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

/** 在宿主继承链中解析颜色，隔离文档无需定义宿主的变量。 */
function resolvedSurfaceColors(root: HTMLElement): SurfaceColors {
  const style = getComputedStyle(root);
  const probe = root.ownerDocument.createElement('span');
  probe.hidden = true;
  root.append(probe);
  try {
    return Object.fromEntries(
      SURFACE_PROPERTIES.flatMap((name) => {
        const value = style.getPropertyValue(name).trim();
        if (!value) {
          return [];
        }
        probe.style.backgroundColor = '';
        probe.style.backgroundColor = value;
        const color = getComputedStyle(probe).backgroundColor;
        return color && !color.includes('var(') ? [[name, color]] : [];
      }),
    );
  } finally {
    probe.remove();
  }
}
