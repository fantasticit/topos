import { SURFACE_PROPERTIES, type SurfaceAppearancePush } from '@topos/plugin-contract';

/** 抢先接住宿主状态，并在插件异步初始化重刷根属性时重新落地最新状态。 */
export function createAppearanceSync(root: HTMLElement, waitForThemeCommit: boolean) {
  let latest: SurfaceAppearancePush | undefined;
  let finishPending: (() => void) | undefined;
  const priorSequence = Number(root.dataset['themeRequest']);
  let requestSequence =
    Number.isSafeInteger(priorSequence) && priorSequence > 0 ? priorSequence : 0;
  const applied = new Set<string>();
  const paint = () => {
    if (latest === undefined) {
      return;
    }
    for (const name of SURFACE_PROPERTIES) {
      const value = latest.surfaces?.[name];
      if (value) {
        if (root.style.getPropertyValue(name) !== value) {
          root.style.setProperty(name, value);
        }
        applied.add(name);
      } else if (applied.delete(name)) {
        root.style.removeProperty(name);
      }
    }
    if (root.dataset['scheme'] !== latest.scheme) {
      root.dataset['scheme'] = latest.scheme;
    }
    if (root.dataset['bgImage'] !== latest.backgroundImage) {
      root.dataset['bgImage'] = latest.backgroundImage;
    }
    if (latest.controlStyle === 'illustrated') {
      if (root.dataset['controlStyle'] !== 'illustrated') {
        root.dataset['controlStyle'] = 'illustrated';
      }
    } else {
      delete root.dataset['controlStyle'];
    }
    const motion = latest.motion === 'reduce' ? 'reduce' : 'system';
    if (root.dataset['motion'] !== motion) {
      root.dataset['motion'] = motion;
    }
    if (root.style.colorScheme !== latest.scheme) {
      root.style.colorScheme = latest.scheme;
    }
  };
  const observer = new MutationObserver(paint);
  const awaitThemeCommit = (identity: string): Promise<void> | undefined => {
    if (!waitForThemeCommit) {
      return;
    }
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
      requestSequence += 1;
      const identity = `${value.scheme}:${value.backgroundImage}:${requestSequence}`;
      if (waitForThemeCommit) {
        root.dataset['themeRequest'] = String(requestSequence);
      }
      paint();
      observer.observe(root, {
        attributes: true,
        attributeFilter: [
          'data-scheme',
          'data-bg-image',
          'data-control-style',
          'data-motion',
          'style',
        ],
      });
      return awaitThemeCommit(identity);
    },
    stop() {
      finishPending?.();
      observer.disconnect();
      latest = undefined;
    },
  };
}
