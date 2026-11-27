import 'antd/dist/reset.css';
import '@topos/ui/shared/theme/tokens.css';
import '@topos/ui/shared/ui/markdown.css';
import zhCN from 'antd/locale/zh_CN';
import { createRoot, type Root } from 'react-dom/client';
import {
  surfaceRootOptions,
  connectPluginSurface,
  type PluginSurfaceClient,
} from '@topos/plugin-ui-api';
import { SurfaceConfigProvider } from '@topos/ui/shared/theme/SurfaceConfigProvider.js';

import { skillWorkspaceListingOf } from '../browser.js';
import {
  paintSurfaceRoot,
  surfaceAppearanceOf,
  type SkillSurfaceAppearance,
} from './appearance.js';
import { SkillCatalogPage as SkillCatalog } from './SkillCatalogPage.js';

export { SkillCatalogPage as SkillCatalog } from './SkillCatalogPage.js';

async function renderSkillSurface(
  root: Root,
  client: PluginSurfaceClient,
  appearance: SkillSurfaceAppearance,
): Promise<void> {
  const listing = skillWorkspaceListingOf(await client.call('workspace.list'));
  if (listing === null) {
    throw new Error('当前工作区信息不可用。');
  }
  root.render(
    <SurfaceConfigProvider
      locale={zhCN}
      scheme={appearance.scheme}
      typeSize={appearance.typeSize}
      button={{ autoInsertSpace: false }}
    >
      <SkillCatalog client={client} listing={listing} />
    </SurfaceConfigProvider>,
  );
}

export async function mountSkillSurface(
  element: HTMLElement,
  providedClient?: PluginSurfaceClient,
): Promise<() => void> {
  const root = createRoot(element, surfaceRootOptions());
  let ownedClient: PluginSurfaceClient | undefined;
  try {
    const client =
      providedClient ??
      (ownedClient = await connectPluginSurface('skills', { waitForThemeCommit: true }));
    const appearance = await surfaceAppearanceOf(client);
    if (ownedClient !== undefined) {
      paintSurfaceRoot(document.documentElement, appearance);
    }
    await renderSkillSurface(root, client, appearance);
    return () => {
      root.unmount();
      ownedClient?.close();
    };
  } catch (error) {
    root.unmount();
    ownedClient?.close();
    throw error;
  }
}

const element = document.querySelector<HTMLElement>('[data-plugin-standalone="skills"]');
if (element !== null) {
  void mountSkillSurface(element).catch(() => {
    element.dataset.surfaceState = 'failed';
    element.textContent = '技能目录暂时无法打开。请检查插件状态后重试。';
  });
}
