import { useLayoutEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { imageVisibilityLimit } from '@topos/ui/shared/theme/use-wallpaper-contrast.js';
import type { BackgroundResource } from '@/features/preferences/model/background-resource.js';
import { BackgroundMedia } from '@/features/preferences/ui/BackgroundMedia.js';
import { DEFAULT_APPEARANCE } from '@/shared/theme/appearance.js';
import '@/shared/theme/tokens.css';

export interface WallpaperFixtureState {
  readonly resource: BackgroundResource;
  readonly scheme: 'light' | 'dark';
}
declare global {
  interface Window {
    setWallpaperForTest?: (state: WallpaperFixtureState) => Promise<void>;
  }
}

/** 只挂载真实背景层，截图区域不包含会造成差分假阳性的控件。 */
function WallpaperFixture() {
  const [state, setState] = useState<WallpaperFixtureState>();
  useLayoutEffect(() => {
    window.setWallpaperForTest = async (next) => {
      const source = next.resource.poster ?? next.resource.src;
      if (source === undefined) {
        throw new Error('像素夹具缺少图像资源');
      }
      await imageVisibilityLimit(source, next.scheme, next.resource.id);
      flushSync(() => setState(next));
    };
    return () => {
      delete window.setWallpaperForTest;
    };
  }, []);
  const scheme = state?.scheme ?? 'light';
  return (
    <BackgroundMedia
      resource={state?.resource ?? null}
      appearance={{ ...DEFAULT_APPEARANCE, scheme, schemePreference: scheme }}
      onError={(message) => {
        if (message !== '') {
          throw new Error(message);
        }
      }}
    />
  );
}

const root = document.getElementById('root');
if (root === null) {
  throw new Error('像素夹具缺少挂载节点');
}
createRoot(root).render(<WallpaperFixture />);
