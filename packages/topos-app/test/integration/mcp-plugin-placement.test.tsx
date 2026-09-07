import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/app/App.js';
import { ConnectorsPane } from '@/app/composition/AppPanes.js';
import { AppSettings } from '@/app/composition/AppSettings.js';
import { initialState } from '@/app/composition/app-state.js';
import { type McpPort } from '@/features/mcp/model/mcp-port.js';

import { createFakeHost } from '../fake-host.js';

afterEach(cleanup);

const port: McpPort = {
  load: async () => ({ version: 1, servers: [] }),
  upsert: async () => ({ version: 1, servers: [] }),
  remove: async () => ({ version: 1, servers: [] }),
  setEnabled: async () => ({ version: 1, servers: [] }),
  test: async () => ({ ok: true, servers: [], tools: [], diagnostics: [] }),
  activate: async () => ({
    test: { ok: true, servers: [], tools: [], diagnostics: [] },
    config: { version: 1, servers: [] },
  }),
  import: async () => ({ config: { version: 1, servers: [] }, errors: [] }),
};

describe('MCP 管理入口', () => {
  it('通过连接器目录进入完整的 MCP 管理', async () => {
    render(<ConnectorsPane defaultTab="mcp" mcp={port} />);

    const mcpTab = document.querySelector('[data-tab="connectors"]');
    expect(mcpTab).not.toBeNull();
    expect(mcpTab?.querySelector('svg')).not.toBeNull();
    await userEvent.setup().click(screen.getByRole('button', { name: '管理连接与自定义接入' }));
    await waitFor(() => expect(document.querySelector('[data-mcp-center="true"]')).not.toBeNull());
  });

  it('不再出现在设置导航中', () => {
    const state = initialState();
    render(
      <AppSettings
        scheme={state.scheme}
        dispatch={() => undefined}
        {...({ mcp: port } as { mcp: McpPort })}
      />,
    );

    expect(document.querySelector('[data-settings-pane="mcp"]')).toBeNull();
  });

  it('应用组合根把宿主管理端口接入插件页', async () => {
    const user = userEvent.setup();
    const host = createFakeHost();
    const original = host.call.bind(host);
    host.call = async (method, params) => {
      const result = await original(method, params);
      if (method === 'workspace.list') {
        return [{ id: 'main', name: 'main' }];
      }
      if (method === 'capability.list') {
        return [
          {
            id: 'mcp',
            packageName: '@topos/plugin-mcp',
            enabled: true,
            selfEnabled: true,
          },
        ];
      }
      if (method === 'mcp.list') {
        return { version: 1, servers: [] };
      }
      return result;
    };
    render(
      <App
        bridge={host}
        initial={{ ...initialState(), route: 'connectors', workspaceId: 'main' }}
      />,
    );

    const tab = await waitFor(() => {
      const found = document.querySelector('[data-tab="connectors"]');
      if (found === null) {
        throw new Error('MCP 页签尚未挂载');
      }
      return found;
    });
    await user.click(tab);

    await userEvent.setup().click(screen.getByRole('button', { name: '管理连接与自定义接入' }));
    await waitFor(() => expect(document.querySelector('[data-mcp-center="true"]')).not.toBeNull());
    expect(host.calls.some((call) => call.method === 'mcp.list')).toBe(true);
  });
});
