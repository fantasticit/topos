import { IconContext } from '@phosphor-icons/react';

import { useWindowChrome } from '@/platform/desktop/use-window-chrome.js';
import { usePointerModality } from '@/shared/lib/use-pointer-modality.js';
import '@/shared/theme/antd-button.css';
import '@/shared/theme/antd-message.css';
import '@/shared/theme/antd-modal.css';
import type { AppProps } from './app-props.js';
import { AppWorkspace } from './composition/AppWorkspace.js';
import { useIdlePreload } from './composition/idle-preload.js';
import { SurfaceRetentionProvider } from './routing/surface-retention.js';
import { NavigationGuardProvider } from '@/shared/ui/NavigationGuard.js';
export function App(props: AppProps) {
  useWindowChrome();
  usePointerModality();
  useIdlePreload();
  /*
   * **图标的全局默认走图标库自己的通道。**
   *
   * Phosphor 是 fill-based：权重由 `weight` 属性给，CSS 的 `stroke-width` 对它无效
   * （换库时踩过——两条 `stroke-width` 规则一夜之间变成死代码）。
   * `regular` 是与正文同权的那一档；选中态在各处显式传 `fill`，那是一次渲染决定。
   */
  return (
    <IconContext.Provider value={{ weight: 'regular', size: 16 }}>
      {/* 插件界面会话登记挂在工作台根部：窗口关闭（pagehide）时吊销全部界面会话。 */}
      <SurfaceRetentionProvider>
        <NavigationGuardProvider>
          <AppWorkspace {...props} />
        </NavigationGuardProvider>
      </SurfaceRetentionProvider>
    </IconContext.Provider>
  );
}
