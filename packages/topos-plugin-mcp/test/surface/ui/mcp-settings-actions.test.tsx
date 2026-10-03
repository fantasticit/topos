// @vitest-environment jsdom
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { type McpPort } from '@/surface/model/mcp-port.js';
import { type McpServerRow, type McpTestResult } from '@/surface/model/mcp-types.js';
import { McpCenter } from '@/surface/ui/McpCenter.js';

afterEach(cleanup);

const enabledServer: McpServerRow = {
  id: 'remote',
  name: '远端服务',
  enabled: true,
  toolApproval: 'ask',
  transport: 'streamable-http',
  url: { configured: true },
};

function testResult(): McpTestResult {
  return {
    ok: true,
    servers: [{ id: 'remote', tools: ['mcp__remote__search'] }],
    tools: [{ name: 'mcp__remote__search', inputSchema: { type: 'object' } }],
    diagnostics: [],
  };
}

function targetOf() {
  const remove = vi.fn(async () => ({ version: 1 as const, servers: [] }));
  const setEnabled = vi.fn(async (_id: string, enabled: boolean) => ({
    version: 1 as const,
    servers: [{ ...enabledServer, enabled }],
  }));
  const test = vi.fn(async () => testResult());
  const port: McpPort = {
    load: async () => ({ version: 1, servers: [enabledServer] }),
    upsert: async () => ({ version: 1, servers: [enabledServer] }),
    remove,
    setEnabled,
    test,
    activate: async () => ({
      test: testResult(),
      config: { version: 1, servers: [enabledServer] },
    }),
    import: async () => ({ config: { version: 1, servers: [enabledServer] }, errors: [] }),
  };
  return { port, remove, setEnabled, test };
}

describe('MCP 服务操作', () => {
  it('已启用服务可以停用，并在确认后从共享配置删除', async () => {
    const user = userEvent.setup();
    const target = targetOf();
    render(<McpCenter port={target.port} />);
    await waitFor(() =>
      expect(document.querySelector('[data-mcp-enable="remote"]')).not.toBeNull(),
    );

    await user.click(document.querySelector('[data-mcp-enable="remote"]')!);
    await waitFor(() => expect(target.setEnabled).toHaveBeenCalledWith('remote', false));

    await user.click(document.querySelector('[data-mcp-more="remote"]')!);
    await waitFor(() =>
      expect(document.querySelector('[data-mcp-remove="remote"]')).not.toBeNull(),
    );
    await user.click(document.querySelector('[data-mcp-remove="remote"]')!);
    await waitFor(() =>
      expect(document.querySelector('.ant-modal-confirm-btns .ant-btn-primary')).not.toBeNull(),
    );
    fireEvent.click(document.querySelector('.ant-modal-confirm-btns .ant-btn-primary')!);

    await waitFor(() => expect(target.remove).toHaveBeenCalledWith('remote'));
  });

  it('工具页支持重新发现，并可按层级返回服务详情和列表', async () => {
    const user = userEvent.setup();
    const target = targetOf();
    render(<McpCenter port={target.port} />);
    await waitFor(() => expect(document.querySelector('[data-mcp-test="remote"]')).not.toBeNull());
    await user.click(document.querySelector('[data-mcp-test="remote"]')!);
    await waitFor(() =>
      expect(document.querySelector('[data-mcp-open-tools="remote"]')).not.toBeNull(),
    );
    await user.click(document.querySelector('[data-mcp-open-tools="remote"]')!);

    await user.click(document.querySelector('[data-mcp-tools-retest="remote"]')!);
    await waitFor(() => expect(target.test).toHaveBeenCalledTimes(2));
    await user.click(document.querySelector('button[aria-label="返回上一层"]')!);
    await waitFor(() =>
      expect(document.querySelector('[data-mcp-detail="remote"]')).not.toBeNull(),
    );
    await user.click(document.querySelector('button[aria-label="返回上一层"]')!);
    await waitFor(() => expect(document.querySelector('[data-mcp-list="true"]')).not.toBeNull());
  });
});
