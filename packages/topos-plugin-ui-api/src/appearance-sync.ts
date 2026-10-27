import type { SurfaceAppearancePush } from '@topos/plugin-contract';

/** 抢先接住宿主状态，并在插件异步初始化重刷根属性时重新落地最新状态。 */
export function createAppearanceSync(root: HTMLElement) {
  let latest: SurfaceAppearancePush | undefined;
  let finishPending: (() => void) | undefined;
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
  const waitForThemeCommit = (value: SurfaceAppearancePush): Promise<void> | undefined => {
    if (root.dataset['themeCommitRequired'] !== 'true') {
      return;
    }
    const identity = `${value.scheme}:${value.backgroundImage}`;
    return new Promise<void>((resolve) => {
      const commitObserver = new MutationObserver(() => {
        if (root.dataset['themeCommitted'] === identity) {
          finishPending?.();
        }
      });
      finishPending = () => {
        commitObserver.disconnect();
        finishPending = undefined;
        resolve();
      };
      commitObserver.observe(root, {
        attributes: true,
        attributeFilter: ['data-theme-committed'],
      });
      if (root.dataset['themeCommitted'] === identity) {
        finishPending();
      }
    });
  };
  return {
    apply(value: SurfaceAppearancePush) {
      finishPending?.();
      latest = value;
      root.removeAttribute('data-theme-committed');
      paint();
      observer.observe(root, {
        attributes: true,
        attributeFilter: ['data-scheme', 'data-bg-image'],
      });
      return waitForThemeCommit(value);
    },
    stop() {
      finishPending?.();
      observer.disconnect();
      latest = undefined;
    },
  };
}
