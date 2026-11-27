import { surfaceRootOptions } from '@topos/plugin-ui-api';
import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { useMemo, useState, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { useSurfaceAntdTheme } from '@topos/ui/shared/theme/SurfaceConfigProvider.js';

import { createMemoryPort } from './data/memory-port.js';
import { MemoryCenter } from './ui/MemoryCenter.js';

/** 设置页只用到 surface client 的这两样：平台能力（读工作区）与本插件 control。 */
export type MemorySurfaceClient = Pick<PluginSurfaceClient, 'call' | 'callControl' | 'close'>;

/**
 * 当前工作区 id；没选工作区时为空串（记忆页此时只呈现用户级）。
 * 回包形状不对一律当作读不到，不猜一个工作区出来。
 */
export async function currentWorkspaceIdOf(client: MemorySurfaceClient): Promise<string> {
  const listing = await client.call('workspace.list');
  if (typeof listing !== 'object' || listing === null) {
    throw new Error('当前工作区信息不可用。');
  }
  const current = (listing as { readonly currentWorkspaceId?: unknown }).currentWorkspaceId;
  if (current !== null && current !== undefined && typeof current !== 'string') {
    throw new Error('当前工作区信息不可用。');
  }
  return current ?? '';
}

export type MemorySurfaceScheme = 'light' | 'dark';

/**
 * 平台当前的配色（`appearance.tokens`）。iframe 读不到 App 的媒体查询之外的设置——用户可以在
 * 系统亮色下把应用设成暗色——所以以平台说的为准；问不到就退回亮色，不猜系统设置。
 */
export async function surfaceSchemeOf(client: MemorySurfaceClient): Promise<MemorySurfaceScheme> {
  try {
    const tokens = (await client.call('appearance.tokens')) as {
      readonly appearance?: { readonly scheme?: unknown };
    } | null;
    return tokens?.appearance?.scheme === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

/** 主色接在本页的品牌色 token 上，与 App 同一条规矩：界面上不出现第二种主色。 */
function brandColor(): string | undefined {
  const value = getComputedStyle(document.documentElement).getPropertyValue('--brand').trim();
  return value === '' ? undefined : `hsl(${value})`;
}

export function MemorySurfaceApp(props: {
  readonly client: MemorySurfaceClient;
  readonly workspaceId: string;
  readonly scheme?: MemorySurfaceScheme | undefined;
}) {
  const port = useMemo(
    () =>
      createMemoryPort(
        { call: (method, params) => props.client.callControl(method, params) },
        props.workspaceId,
      ),
    [props.client, props.workspaceId],
  );
  const [configureHandle, setConfigureHandle] = useState<string>();
  useEffect(() => {
    let alive = true;
    void props.client.call('navigation.targets').then(
      (value) => {
        const target = (value as { targets?: Record<string, string> })?.targets?.[
          'plugin-config:@topos/plugin-memory'
        ];
        if (alive && typeof target === 'string') {
          setConfigureHandle(target);
        }
      },
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [props.client]);
  const brand = brandColor();
  const surfaceTheme = useSurfaceAntdTheme(props.scheme ?? 'light');
  return (
    <ConfigProvider
      locale={zhCN}
      button={{ autoInsertSpace: false }}
      theme={{
        ...surfaceTheme,
        token: {
          ...surfaceTheme.token,
          ...(brand === undefined ? {} : { colorPrimary: brand, colorLink: brand }),
        },
      }}
    >
      <MemoryCenter
        port={port}
        onConfigure={
          configureHandle === undefined
            ? undefined
            : async () => {
                await props.client.call('navigation.open', { handle: configureHandle });
              }
        }
      />
    </ConfigProvider>
  );
}

/** 用宿主持有的客户端挂载记忆页；连接的生命周期仍归宿主。 */
export async function mountMemorySurface(
  element: HTMLElement,
  client: MemorySurfaceClient,
): Promise<() => void> {
  const [workspaceId, scheme] = await Promise.all([
    currentWorkspaceIdOf(client),
    surfaceSchemeOf(client),
  ]);
  const root = createRoot(element, surfaceRootOptions());
  root.render(<MemorySurfaceApp client={client} workspaceId={workspaceId} scheme={scheme} />);
  return () => {
    root.unmount();
  };
}
