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

  /*
   * 承载本界面的外层由 ui-api 客户端收起：它把没被 `preventDefault` / `stopPropagation` 认领的
   * Esc 转成 `surface.dismiss`。这里用同一判据、排在队尾的监听代表那一路。
   */
  it('「更多」弹出层开着时 Esc 只收起它并认领；再按 Esc 才轮到外层', async () => {
    const user = userEvent.setup();
    const target = targetOf();
    render(<McpCenter port={target.port} />);
    await waitFor(() => expect(document.querySelector('[data-mcp-more="remote"]')).not.toBeNull());
    const more = document.querySelector<HTMLElement>('[data-mcp-more="remote"]')!;
    await user.click(more);
    await waitFor(() => expect(more.getAttribute('aria-expanded')).toBe('true'));

    const dismissed: string[] = [];
    const platformDismiss = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented && !event.cancelBubble) {
        dismissed.push('outer');
      }
    };
    window.addEventListener('keydown', platformDismiss);
    // 焦点先移进弹出层（键盘用户 Tab 进去的样子），收起后应回到触发它的按钮。
    document.querySelector<HTMLElement>('[data-mcp-edit="remote"]')?.focus();
    try {
      await user.keyboard('{Escape}');
      await waitFor(() => expect(more.getAttribute('aria-expanded')).toBe('false'));
      expect(dismissed).toEqual([]);
      expect(document.activeElement).toBe(more);

      await user.keyboard('{Escape}');
      expect(dismissed).toEqual(['outer']);
    } finally {
      window.removeEventListener('keydown', platformDismiss);
    }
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
