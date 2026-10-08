import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { useMemo } from 'react';
import { createRoot } from 'react-dom/client';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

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

export function MemorySurfaceApp(props: {
  readonly client: MemorySurfaceClient;
  readonly workspaceId: string;
}) {
  const port = useMemo(
    () =>
      createMemoryPort(
        { call: (method, params) => props.client.callControl(method, params) },
        props.workspaceId,
      ),
    [props.client, props.workspaceId],
  );
  return (
    <ConfigProvider locale={zhCN}>
      <MemoryCenter port={port} />
    </ConfigProvider>
  );
}

/** 连上平台、读一次当前工作区、挂上记忆页；返回卸载函数。连接方式由调用方给（用例换成假的）。 */
export async function mountMemorySurface(
  element: HTMLElement,
  connect: () => Promise<MemorySurfaceClient>,
): Promise<() => void> {
  const client = await connect();
  const workspaceId = await currentWorkspaceIdOf(client);
  const root = createRoot(element);
  root.render(<MemorySurfaceApp client={client} workspaceId={workspaceId} />);
  return () => {
    root.unmount();
    client.close();
  };
}
