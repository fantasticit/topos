import 'antd/dist/reset.css';
import '@topos/ui/shared/theme/tokens.css';
import { SurfaceConfigProvider } from '@topos/ui/shared/theme/SurfaceConfigProvider.js';
import zhCN from 'antd/locale/zh_CN';
import { useMemo, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
  surfaceRootOptions,
  connectPluginSurface,
  type PluginSurfaceClient,
} from '@topos/plugin-ui-api';
import { createWikiService } from './data/wiki-service.js';
import { paintSurfaceRoot, surfaceAppearanceOf, type WikiSurfaceAppearance } from './appearance.js';
import { WikiRoute } from './ui/WikiPane.js';
import './standalone.css';

interface WorkspaceListing {
  readonly currentWorkspaceId: string;
  readonly workspaces: readonly { readonly id: string; readonly name: string }[];
}

function isWorkspaceListing(value: unknown): value is WorkspaceListing {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const row = value as Record<string, unknown>;
  return (
    typeof row.currentWorkspaceId === 'string' &&
    Array.isArray(row.workspaces) &&
    row.workspaces.every(
      (workspace) =>
        typeof workspace === 'object' &&
        workspace !== null &&
        typeof (workspace as Record<string, unknown>).id === 'string' &&
        typeof (workspace as Record<string, unknown>).name === 'string',
    )
  );
}

function WikiSurfaceApp(props: {
  readonly client: PluginSurfaceClient;
  readonly listing: WorkspaceListing;
}) {
  const [workspaceId, setWorkspaceId] = useState(props.listing.currentWorkspaceId);
  const service = useMemo(
    () =>
      createWikiService({
        call: (method, params) => props.client.callControl(method, params),
      }),
    [props.client],
  );
  return (
    <WikiRoute
      service={service}
      workspaceId={workspaceId}
      workspaces={props.listing.workspaces}
      onWorkspace={(nextId) => {
        void props.client.call('workspace.select', { workspaceId: nextId }).then(() => {
          setWorkspaceId(nextId);
        });
      }}
      onCompose={(text) => {
        void props.client.call('composer.insertText', { text });
      }}
    />
  );
}

async function renderWiki(
  root: Root,
  client: PluginSurfaceClient,
  appearance: WikiSurfaceAppearance,
): Promise<void> {
  const listing = await client.call('workspace.list');
  if (!isWorkspaceListing(listing)) {
    throw new Error('当前工作区信息不可用。');
  }
  root.render(
    <SurfaceConfigProvider
      locale={zhCN}
      scheme={appearance.scheme}
      typeSize={appearance.typeSize}
      button={{ autoInsertSpace: false }}
    >
      <WikiSurfaceApp client={client} listing={listing} />
    </SurfaceConfigProvider>,
  );
}

export async function mountWikiSurface(
  element: HTMLElement,
  providedClient?: PluginSurfaceClient,
): Promise<() => void> {
  const root = createRoot(element, surfaceRootOptions());
  const ownsClient = providedClient === undefined;
  let ownedClient: PluginSurfaceClient | undefined;
  try {
    const client =
      providedClient ??
      (ownedClient = await connectPluginSurface('wiki', { waitForThemeCommit: true }));
    const appearance = await surfaceAppearanceOf(client);
    if (ownsClient) {
      paintSurfaceRoot(document.documentElement, appearance);
    }
    await renderWiki(root, client, appearance);
    return () => {
      root.unmount();
      if (ownsClient) {
        client.close();
      }
    };
  } catch (error) {
    root.unmount();
    ownedClient?.close();
    throw error;
  }
}

const element = document.querySelector<HTMLElement>('[data-plugin-standalone="wiki"]');
if (element !== null) {
  void mountWikiSurface(element).catch(() => {
    element.dataset.surfaceState = 'failed';
    element.textContent = '知识库暂时无法打开。请检查插件状态后重试。';
  });
}
