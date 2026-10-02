import { ConnectorsPane } from '@/app/composition/AppPanes.js';
import { render } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

it('外部连接器入口使用 MCP 能力，不读取远程消息通道', async () => {
  const load = vi.fn().mockResolvedValue({ version: 1, servers: [] });
  const view = render(
    <ConnectorsPane
      page="plugins"
      mcp={{
        load,
        upsert: vi.fn(),
        remove: vi.fn(),
        setEnabled: vi.fn(),
        test: vi.fn(),
        activate: vi.fn(),
        import: vi.fn(),
      }}
    />,
  );
  const tabs = [...view.container.querySelectorAll('[data-tab]')].map((node) =>
    node.getAttribute('data-tab'),
  );
  expect(tabs).toEqual(['plugins', 'connectors', 'mcp']);
});
