import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { McpCenter } from '@/McpCenter.js';
import type { McpServerRow } from '@/mcp-commands.js';
import type { McpPort } from '@/use-mcp.js';

afterEach(cleanup);

const server: McpServerRow = {
  id: 'remote',
  name: '远端服务',
  enabled: false,
  toolApproval: 'ask',
  transport: 'streamable-http',
  url: { configured: true },
  bearer: { configured: true as const, source: 'stored' as const },
};

function portOf(row = server): {
  readonly port: McpPort;
  readonly enabled: ReturnType<typeof vi.fn>;
  readonly importer: ReturnType<typeof vi.fn>;
  readonly load: ReturnType<typeof vi.fn>;
  readonly upsert: ReturnType<typeof vi.fn>;
} {
  const enabled = vi.fn(async (_id: string, value: boolean) => ({
    version: 1 as const,
    servers: [{ ...row, enabled: value }],
  }));
  const load = vi.fn(async () => ({ version: 1 as const, servers: [row] }));
  const upsert = vi.fn(async () => ({ version: 1 as const, servers: [row] }));
  const importer = vi.fn(async () => ({
    config: { version: 1 as const, servers: [server] },
    errors: [],
  }));
  return {
    enabled,
    importer,
    load,
    upsert,
    port: {
      load,
      upsert,
      remove: async () => ({ version: 1, servers: [] }),
      setEnabled: enabled,
      test: async () => ({
        ok: true,
        servers: [{ id: 'remote', tools: ['mcp__remote__search'] }],
        diagnostics: [],
      }),
      import: importer,
    },
  };
}

describe('MCP 设置页', () => {
  it('加载服务器、切换启用并展示连接测试状态', async () => {
    const user = userEvent.setup();
    const target = portOf();
    render(<McpCenter port={target.port} />);
    await waitFor(() =>
      expect(document.querySelector('[data-mcp-server="remote"]')).not.toBeNull(),
    );

    fireEvent.click(document.querySelector('[data-mcp-enable="remote"]')!);
    await waitFor(() => expect(target.enabled).toHaveBeenCalledWith('remote', true));
    await user.click(document.querySelector('[data-mcp-test="remote"]')!);
    await waitFor(() =>
      expect(document.querySelector('[data-mcp-test-result="ok"]')).not.toBeNull(),
    );
  });

  it('启用受信任服务器前要求用户确认免审批风险', async () => {
    const user = userEvent.setup();
    const target = portOf({ ...server, toolApproval: 'trusted' as const });
    render(<McpCenter port={target.port} />);
    await waitFor(() =>
      expect(document.querySelector('[data-mcp-enable="remote"]')).not.toBeNull(),
    );

    await user.click(document.querySelector('[data-mcp-enable="remote"]')!);
    expect(target.enabled).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(document.querySelector('[data-mcp-trust-confirm="remote"]')).not.toBeNull(),
    );
    await user.click(document.querySelector('[data-mcp-trust-confirm="remote"]')!);

    await waitFor(() => expect(target.enabled).toHaveBeenCalledWith('remote', true));
  });

  it('编辑受信任服务器时持续展示免逐次审批的安全后果', async () => {
    const user = userEvent.setup();
    render(<McpCenter port={portOf({ ...server, toolApproval: 'trusted' as const }).port} />);
    await waitFor(() => expect(document.querySelector('[data-mcp-edit="remote"]')).not.toBeNull());
    await user.click(document.querySelector('[data-mcp-edit="remote"]')!);

    await waitFor(() => expect(document.querySelector('[data-mcp-trust-warning]')).not.toBeNull());
  });

  it('连接配置保存后清除旧测试结果，避免把旧连接状态继续当成有效', async () => {
    const user = userEvent.setup();
    render(<McpCenter port={portOf().port} />);
    await waitFor(() => expect(document.querySelector('[data-mcp-test="remote"]')).not.toBeNull());
    await user.click(document.querySelector('[data-mcp-test="remote"]')!);
    await waitFor(() =>
      expect(document.querySelector('[data-mcp-test-result="ok"]')).not.toBeNull(),
    );

    await user.click(document.querySelector('[data-mcp-edit="remote"]')!);
    await waitFor(() => expect(document.querySelector('[data-mcp-field="url"]')).not.toBeNull());
    const url = document.querySelector('[data-mcp-field="url"]')!;
    await user.type(url, 'https://localhost/next');
    await user.click(document.querySelector('.ant-modal-footer .ant-btn-primary')!);

    await waitFor(() => expect(document.querySelector('[data-mcp-test-result]')).toBeNull());
  });

  it('保存无效配置时保留编辑器、展示字段错误并聚焦错误摘要', async () => {
    const user = userEvent.setup();
    const target = portOf();
    render(<McpCenter port={target.port} />);
    await waitFor(() => expect(document.querySelector('[data-mcp-add="true"]')).not.toBeNull());
    await user.click(document.querySelector('[data-mcp-add="true"]')!);
    await user.click(document.querySelector('.ant-modal-footer .ant-btn-primary')!);

    await waitFor(() =>
      expect(document.querySelector('[data-mcp-editor-error-summary]')).not.toBeNull(),
    );
    expect(target.upsert).not.toHaveBeenCalled();
    expect(document.querySelector('[data-mcp-field-error="id"]')).not.toBeNull();
    expect(document.querySelector('[data-mcp-field-error="name"]')).not.toBeNull();
    expect(document.querySelector('[data-mcp-field-error="command"]')).not.toBeNull();
    expect(document.activeElement).toBe(document.querySelector('[data-mcp-editor-error-summary]'));
  });

  it('手动刷新期间保留已有服务器列表，避免界面退回首次加载状态', async () => {
    const user = userEvent.setup();
    const target = portOf();
    render(<McpCenter port={target.port} />);
    await waitFor(() =>
      expect(document.querySelector('[data-mcp-server="remote"]')).not.toBeNull(),
    );
    let release: (() => void) | undefined;
    target.load.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ version: 1 as const, servers: [server] });
        }),
    );

    await user.click(document.querySelector('.lucide-refresh-cw')!.closest('button')!);
    expect(document.querySelector('[data-mcp-server="remote"]')).not.toBeNull();
    expect(document.querySelector('[data-mcp-loading="true"]')).toBeNull();
    release?.();
    await waitFor(() => expect(target.load).toHaveBeenCalledTimes(2));
  });

  it('服务器操作进行中阻止同时编辑或删除同一配置', async () => {
    const user = userEvent.setup();
    const target = portOf();
    let release: (() => void) | undefined;
    target.enabled.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ version: 1 as const, servers: [{ ...server, enabled: true }] });
        }),
    );
    render(<McpCenter port={target.port} />);
    await waitFor(() =>
      expect(document.querySelector('[data-mcp-enable="remote"]')).not.toBeNull(),
    );

    await user.click(document.querySelector('[data-mcp-enable="remote"]')!);
    await waitFor(() => expect(target.enabled).toHaveBeenCalledWith('remote', true));
    expect((document.querySelector('[data-mcp-edit="remote"]') as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(
      (document.querySelector('[data-mcp-remove="remote"]') as HTMLButtonElement).disabled,
    ).toBe(true);
    release?.();
    await waitFor(() =>
      expect(
        (document.querySelector('[data-mcp-edit="remote"]') as HTMLButtonElement).disabled,
      ).toBe(false),
    );
  });

  it('服务器卡片与重复操作提供包含服务器名称的可访问语义', async () => {
    render(<McpCenter port={portOf().port} />);
    await waitFor(() =>
      expect(document.querySelector('[data-mcp-server="remote"]')).not.toBeNull(),
    );
    const card = document.querySelector('[data-mcp-server="remote"]')!;
    const headingId = card.getAttribute('aria-labelledby');
    expect(headingId).not.toBeNull();
    expect(document.getElementById(headingId!)?.tagName).toBe('H3');
    for (const selector of [
      '[data-mcp-enable="remote"]',
      '[data-mcp-test="remote"]',
      '[data-mcp-edit="remote"]',
      '[data-mcp-remove="remote"]',
    ]) {
      expect(document.querySelector(selector)?.getAttribute('aria-label')).toContain(server.name);
    }
  });

  it('导入请求进行中锁定提交入口，避免重复写入共享配置', async () => {
    const user = userEvent.setup();
    const target = portOf();
    let release: (() => void) | undefined;
    target.importer.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () =>
            resolve({ config: { version: 1 as const, servers: [server] }, errors: [] });
        }),
    );
    render(<McpCenter port={target.port} />);
    await waitFor(() => expect(document.querySelector('[data-mcp-import="true"]')).not.toBeNull());
    await user.click(document.querySelector('[data-mcp-import="true"]')!);
    const source = document.querySelector('[data-mcp-import-source]') as HTMLTextAreaElement;
    fireEvent.change(source, { target: { value: '{"mcpServers":{}}' } });
    const submit = document.querySelector('[data-mcp-import-submit]') as HTMLButtonElement;

    fireEvent.click(submit);
    await waitFor(() => expect(submit.disabled).toBe(true));
    fireEvent.click(submit);
    expect(target.importer).toHaveBeenCalledTimes(1);

    release?.();
    await waitFor(() => expect(document.querySelector('[data-mcp-import-source]')).toBeNull());
  });

  it('连接发现大量工具时限制默认展示数量并保留可展开的完整清单', async () => {
    const user = userEvent.setup();
    const target = portOf();
    const tools = Array.from({ length: 8 }, (_, index) => `mcp__remote__tool_${index}`);
    render(
      <McpCenter
        port={{
          ...target.port,
          test: async () => ({
            ok: true,
            servers: [{ id: 'remote', tools }],
            diagnostics: [],
          }),
        }}
      />,
    );
    await waitFor(() => expect(document.querySelector('[data-mcp-test="remote"]')).not.toBeNull());
    await user.click(document.querySelector('[data-mcp-test="remote"]')!);

    await waitFor(() => expect(document.querySelector('[data-mcp-tool-overflow]')).not.toBeNull());
    expect(document.querySelectorAll('[data-mcp-tool-preview]')).toHaveLength(5);
  });

  it('编辑秘密字段时不回填已有值', async () => {
    const user = userEvent.setup();
    render(<McpCenter port={portOf().port} />);
    await waitFor(() => expect(document.querySelector('[data-mcp-edit="remote"]')).not.toBeNull());
    await user.click(document.querySelector('[data-mcp-edit="remote"]')!);

    const bearer = document.querySelector('[data-mcp-field="bearer"]') as HTMLInputElement;
    expect(bearer.value).toBe('');
    expect((document.querySelector('[data-mcp-field="url"]') as HTMLInputElement).value).toBe('');
  });

  it('未重新输入已遮罩的 URL 时，保存请求省略该字段以保留原值', async () => {
    const user = userEvent.setup();
    const target = portOf();
    render(<McpCenter port={target.port} />);
    await waitFor(() => expect(document.querySelector('[data-mcp-edit="remote"]')).not.toBeNull());
    await user.click(document.querySelector('[data-mcp-edit="remote"]')!);
    await user.click(document.querySelector('.ant-modal-footer .ant-btn-primary')!);

    await waitFor(() => expect(target.upsert).toHaveBeenCalledTimes(1));
    expect(target.upsert.mock.calls[0]?.[0]).not.toHaveProperty('url');
  });

  it('把已有秘密按来源与三态操作逐项呈现，并为新秘密提供独立字段', async () => {
    const user = userEvent.setup();
    const stdio: McpServerRow = {
      id: 'local-tool',
      name: '本地工具',
      enabled: false,
      toolApproval: 'ask',
      transport: 'stdio',
      command: 'mcp-server',
      env: {
        API_KEY: { configured: true, source: 'environment', name: 'MCP_API_KEY' },
        TOKEN: { configured: true, source: 'stored' },
      },
    };
    render(<McpCenter port={portOf(stdio).port} />);
    await waitFor(() =>
      expect(document.querySelector('[data-mcp-edit="local-tool"]')).not.toBeNull(),
    );
    await user.click(document.querySelector('[data-mcp-edit="local-tool"]')!);

    const environmentRow = document.querySelector('[data-mcp-existing-secret="API_KEY"]');
    expect(environmentRow?.getAttribute('data-mcp-secret-source')).toBe('environment');
    expect(environmentRow?.getAttribute('data-mcp-secret-operation')).toBe('preserve');
    expect(document.querySelector('[data-mcp-field="secrets"]')).toBeNull();
    await user.click(document.querySelector('[data-mcp-add-secret]')!);
    expect(document.querySelector('[data-mcp-new-secret-name]')).not.toBeNull();
    expect(document.querySelector('[data-mcp-new-secret-value]')).not.toBeNull();
  });

  it('启停失败时在对应服务器卡片中呈现错误并把键盘焦点移到恢复提示', async () => {
    const target = portOf();
    target.enabled.mockRejectedValueOnce(new Error('RPC unavailable'));
    render(<McpCenter port={target.port} />);
    await waitFor(() =>
      expect(document.querySelector('[data-mcp-enable="remote"]')).not.toBeNull(),
    );

    fireEvent.click(document.querySelector('[data-mcp-enable="remote"]')!);

    await waitFor(() =>
      expect(document.querySelector('[data-mcp-card-error="remote"]')).not.toBeNull(),
    );
    expect(document.querySelector('[data-mcp-error="true"]')).toBeNull();
    expect(document.activeElement).toBe(document.querySelector('[data-mcp-card-error="remote"]'));
    expect(
      document.querySelector('[data-mcp-server="remote"]')?.getAttribute('data-mcp-busy'),
    ).toBe('false');
  });
});
