import { useMemo } from 'react';
import type { SurfaceDefinition, SurfaceProps } from '@topos/ui/surface.js';
import { WIKI_SURFACE } from '../browser.js';
import { createWikiService } from './data/wiki-service.js';
import { WikiRoute } from './ui/WikiPane.js';
function WikiSurface({ active, context }: SurfaceProps) {
  const service = useMemo(() => createWikiService(context.bridge), [context.bridge]);
  if (
    !active ||
    !context.capabilities.some((item) => item.id === WIKI_SURFACE.capabilityId && item.enabled)
  ) {
    return null;
  }
  return (
    <WikiRoute
      service={service}
      workspaceId={context.workspaceId}
      workspaces={context.workspaces}
      onWorkspace={context.onWorkspace}
      onCompose={context.onCompose}
    />
  );
}
/*
 * **贴边**：这一屏是一张自带分栏的工作台（目录树 / 分隔线 / 阅读区各有各的内边距），
 * 外面再套一圈页边距就成了"框里又一个框"——分隔线两头悬空，阅读区反倒更窄。
 * 内边距由 `wiki-pane.module.css` 自己出。
 */
export const wikiSurface: SurfaceDefinition = {
  ...WIKI_SURFACE,
  flush: true,
  Component: WikiSurface,
};
