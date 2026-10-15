/**
 * 把「这一句交给谁」按一块输入框扩展所属插件绑好（design §23.15 v2 修订·偏差 2）：它只读得到自己的
 * 收件人、只写得了自己的附注。界面自报的任何归属都不认——插件身份取自目录里的这块界面。
 */
import { useMemo, useRef } from 'react';

import type { SurfaceComposerPort } from '@/app/routing/plugin-surface-hosting.js';
import { addonVisible, draftAnswerOf, useComposerAddress } from '@/features/conversation/index.js';

export function useComposerPort(pluginId: string): SurfaceComposerPort {
  const address = useComposerAddress();
  const latest = useRef(address);
  latest.current = address;
  return useMemo(
    () => ({
      draft: () => draftAnswerOf(latest.current, pluginId),
      annotate: (value) => latest.current.annotate(pluginId, value),
    }),
    [pluginId],
  );
}

/** 这一块此刻该不该画：`addressed` 的只在这一句交给它所属插件时出现。 */
export function useAddonVisible(surface: {
  readonly pluginId: string;
  readonly composerVisibility?: string | undefined;
}): boolean {
  return addonVisible(surface, useComposerAddress());
}
