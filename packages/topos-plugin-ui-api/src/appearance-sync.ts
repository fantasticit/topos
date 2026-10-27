import type { SurfaceAppearancePush } from '@topos/plugin-contract';

/** 抢先接住宿主状态，并在插件异步初始化重刷根属性时重新落地最新状态。 */
export function createAppearanceSync(root: HTMLElement) {
  let latest: SurfaceAppearancePush | undefined;
  const paint = () => {
    if (latest === undefined) {
      return;
    }
    if (root.dataset['scheme'] !== latest.scheme) {
      root.dataset['scheme'] = latest.scheme;
    }
    if (root.dataset['bgImage'] !== latest.backgroundImage) {
      root.dataset['bgImage'] = latest.backgroundImage;
    }
    if (root.style.colorScheme !== latest.scheme) {
      root.style.colorScheme = latest.scheme;
    }
  };
  const observer = new MutationObserver(paint);
  return {
    apply(value: SurfaceAppearancePush) {
      latest = value;
      paint();
      observer.observe(root, {
        attributes: true,
        attributeFilter: ['data-scheme', 'data-bg-image'],
      });
    },
    stop() {
      observer.disconnect();
      latest = undefined;
    },
  };
}
