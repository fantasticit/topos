// @vitest-environment jsdom
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { type McpPort } from '@/surface/model/mcp-port.js';
import { type McpServerRow, type McpTestResult } from '@/surface/model/mcp-types.js';
import { McpCenter } from '@/surface/ui/McpCenter.js';
import { McpEditor, emptyMcpEditor } from '@/surface/ui/McpEditor.js';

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

function successfulTest(row: McpServerRow): McpTestResult {
  return {
    ok: true,
    servers: [{ id: row.id, tools: [`mcp__${row.id}__search`] }],
    tools: [
      {
        name: `mcp__${row.id}__search`,
        description: '搜索远端内容',
        inputSchema: { type: 'object', properties: { query: { type: 'string' } } },
      },
    ],
    diagnostics: [],
  };
}

function portOf(row = server): {
  readonly port: McpPort;
  readonly activate: ReturnType<typeof vi.fn>;
  readonly enabled: ReturnType<typeof vi.fn>;
  readonly importer: ReturnType<typeof vi.fn>;
  readonly load: ReturnType<typeof vi.fn>;
  readonly test: ReturnType<typeof vi.fn>;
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
  const test = vi.fn(async () => successfulTest(row));
  const activate = vi.fn(async () => ({
    test: successfulTest(row),
    config: { version: 1 as const, servers: [{ ...row, enabled: true }] },
  }));
  return {
    activate,
    enabled,
    importer,
    load,
    test,
    upsert,
    port: {
      load,
      upsert,
      remove: async () => ({ version: 1, servers: [] }),
      setEnabled: enabled,
      test,
      activate,
      import: importer,
    },
  };
}

async function editServer(user: ReturnType<typeof userEvent.setup>, id: string): Promise<void> {
  await waitFor(() => expect(document.querySelector(`[data-mcp-more="${id}"]`)).not.toBeNull());
  await user.click(document.querySelector(`[data-mcp-more="${id}"]`)!);
  const edit = await waitFor(() => {
    const found = document.querySelector(`[data-mcp-edit="${id}"]`);
    if (found === null) {
      throw new Error('服务操作菜单尚未打开');
    }
    return found;
  });
  await user.click(edit);
}

describe('MCP 插件页', () => {
  it('未启用服务器通过单个原子操作完成测试与启用', async () => {
    const target = portOf();
    render(<McpCenter port={target.port} />);
    await waitFor(() =>
      expect(document.querySelector('[data-mcp-server="remote"]')).not.toBeNull(),
    );

    fireEvent.click(document.querySelector('[data-mcp-enable="remote"]')!);
    await waitFor(() => expect(target.activate).toHaveBeenCalledWith('remote'));
    expect(target.test).not.toHaveBeenCalled();
    expect(target.enabled).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(document.querySelector('[data-mcp-test-result="ok"]')).not.toBeNull(),
    );
  });

  it('连接测试失败时保持停用', async () => {
    const user = userEvent.setup();
    const target = portOf();
    target.activate.mockResolvedValueOnce({
      test: {
        ok: false,
        servers: [],
        tools: [],
        diagnostics: [{ serverId: 'remote', phase: 'connect', message: '连接被拒绝' }],
      },
      config: { version: 1, servers: [server] },
    });
    render(<McpCenter port={target.port} />);
    await waitFor(() =>
      expect(document.querySelector('[data-mcp-enable="remote"]')).not.toBeNull(),
    );

    await user.click(document.querySelector('[data-mcp-enable="remote"]')!);

    await waitFor(() => expect(target.activate).toHaveBeenCalledWith('remote'));
    expect(target.enabled).not.toHaveBeenCalled();
  });

  it('连接测试后可以查看工具描述与输入结构', async () => {
    const user = userEvent.setup();
    const target = portOf();
    render(<McpCenter port={target.port} />);
    await waitFor(() => expect(document.querySelector('[data-mcp-test="remote"]')).not.toBeNull());
    await user.click(document.querySelector('[data-mcp-test="remote"]')!);
    await waitFor(() =>
      expect(document.querySelector('[data-mcp-open-tools="remote"]')).not.toBeNull(),
    );
    await user.click(document.querySelector('[data-mcp-open-tools="remote"]')!);

    expect(document.querySelector('[data-mcp-tool="mcp__remote__search"]')).not.toBeNull();
    expect(document.querySelector('[data-mcp-tool-schema="mcp__remote__search"]')).not.toBeNull();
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

    await waitFor(() => expect(target.activate).toHaveBeenCalledWith('remote'));
  });

  it('编辑受信任服务器时持续展示免逐次审批的安全后果', async () => {
    const user = userEvent.setup();
    render(<McpCenter port={portOf({ ...server, toolApproval: 'trusted' as const }).port} />);
    await editServer(user, 'remote');

    await waitFor(() => expect(document.querySelector('[data-mcp-trust-warning]')).not.toBeNull());
  });

  it('导入的下划线 ID 保持只读，同时允许修改显示名', async () => {
    const user = userEvent.setup();
    const target = portOf({ ...server, id: 'github_tools', name: '旧名称' });
    render(<McpCenter port={target.port} />);
    await editServer(user, 'github_tools');

    const id = document.querySelector('[data-mcp-field="id"]') as HTMLInputElement;
    const name = document.querySelector('[data-mcp-field="name"]') as HTMLInputElement;
    expect(id.disabled).toBe(true);
    await user.clear(name);
    await user.type(name, 'GitHub 企业工具');
    await user.click(document.querySelector('[data-mcp-editor-save="true"]')!);

    await waitFor(() => expect(target.upsert).toHaveBeenCalledTimes(1));
    expect(target.upsert.mock.calls[0]?.[0]).toMatchObject({
      id: 'github_tools',
      name: 'GitHub 企业工具',
    });
  });

  it('连接配置保存后清除旧测试结果，避免把旧连接状态继续当成有效', async () => {
    const user = userEvent.setup();
    render(<McpCenter port={portOf().port} />);
    await waitFor(() => expect(document.querySelector('[data-mcp-test="remote"]')).not.toBeNull());
    await user.click(document.querySelector('[data-mcp-test="remote"]')!);
    await waitFor(() =>
      expect(document.querySelector('[data-mcp-test-result="ok"]')).not.toBeNull(),
    );

    await editServer(user, 'remote');
    await waitFor(() => expect(document.querySelector('[data-mcp-field="url"]')).not.toBeNull());
    const url = document.querySelector('[data-mcp-field="url"]')!;
    await user.type(url, 'https://localhost/next');
    await user.click(document.querySelector('[data-mcp-editor-save="true"]')!);

    await waitFor(() => expect(document.querySelector('[data-mcp-test-result]')).toBeNull());
  });

  it('保存无效配置时保留编辑器、展示字段错误并聚焦错误摘要', async () => {
    const user = userEvent.setup();
    const target = portOf();
    render(<McpCenter port={target.port} />);
    await waitFor(() => expect(document.querySelector('[data-mcp-add="true"]')).not.toBeNull());
    await user.click(document.querySelector('[data-mcp-add="true"]')!);
    await user.click(document.querySelector('[data-mcp-editor-save="true"]')!);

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

    // 按语义标记定位，不按图标的 class：后者随图标库走，换一次库就全断。
    await user.click(document.querySelector('[data-mcp-refresh="true"]') as Element);
    expect(document.querySelector('[data-mcp-server="remote"]')).not.toBeNull();
    expect(document.querySelector('[data-mcp-loading="true"]')).toBeNull();
    release?.();
    await waitFor(() => expect(target.load).toHaveBeenCalledTimes(2));
  });

  it('停用服务器后作废当前配置对应的工具发现结果', async () => {
    const user = userEvent.setup();
    const target = portOf({ ...server, enabled: true });
    render(<McpCenter port={target.port} />);
    await waitFor(() => expect(document.querySelector('[data-mcp-test="remote"]')).not.toBeNull());
    await user.click(document.querySelector('[data-mcp-test="remote"]')!);
    await waitFor(() =>
      expect(document.querySelector('[data-mcp-test-result="ok"]')).not.toBeNull(),
    );

    await user.click(document.querySelector('[data-mcp-enable="remote"]')!);

    await waitFor(() => expect(target.enabled).toHaveBeenCalledWith('remote', false));
    expect(document.querySelector('[data-mcp-test-result]')).toBeNull();
  });

  it('配置变更后忽略更早发起的刷新结果', async () => {
    const user = userEvent.setup();
    const enabledServer = { ...server, enabled: true };
    const target = portOf(enabledServer);
    let release: (() => void) | undefined;
    render(<McpCenter port={target.port} />);
    await waitFor(() => expect(document.querySelector('[data-mcp-refresh="true"]')).not.toBeNull());
    target.load.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ version: 1 as const, servers: [enabledServer] });
        }),
    );

    await user.click(document.querySelector('[data-mcp-refresh="true"]')!);
    await user.click(document.querySelector('[data-mcp-enable="remote"]')!);
    await waitFor(() =>
      expect(document.querySelector('[data-mcp-status="disabled"]')).not.toBeNull(),
    );
    release?.();

    await waitFor(() => expect(target.load).toHaveBeenCalledTimes(2));
    expect(document.querySelector('[data-mcp-status="disabled"]')).not.toBeNull();
  });

  it('服务器操作进行中阻止同时编辑或删除同一配置', async () => {
    const user = userEvent.setup();
    const target = portOf();
    let release: (() => void) | undefined;
    target.activate.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () =>
            resolve({
              test: successfulTest(server),
              config: { version: 1 as const, servers: [{ ...server, enabled: true }] },
            });
        }),
    );
    render(<McpCenter port={target.port} />);
    await waitFor(() =>
      expect(document.querySelector('[data-mcp-enable="remote"]')).not.toBeNull(),
    );

    await user.click(document.querySelector('[data-mcp-enable="remote"]')!);
    await waitFor(() => expect(target.activate).toHaveBeenCalledWith('remote'));
    expect((document.querySelector('[data-mcp-more="remote"]') as HTMLButtonElement).disabled).toBe(
      true,
    );
    release?.();
    await waitFor(() =>
      expect(
        (document.querySelector('[data-mcp-more="remote"]') as HTMLButtonElement).disabled,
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
      '[data-mcp-more="remote"]',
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
    fireEvent.change(source, {
      target: { value: '{"mcpServers":{"new_server":{"command":"server"}}}' },
    });
    fireEvent.click(document.querySelector('[data-mcp-import-review="true"]')!);
    const submit = document.querySelector('[data-mcp-import-submit]') as HTMLButtonElement;

    fireEvent.click(submit);
    await waitFor(() => expect(submit.disabled).toBe(true));
    fireEvent.click(submit);
    expect(target.importer).toHaveBeenCalledTimes(1);

    release?.();
    await waitFor(() => expect(document.querySelector('[data-mcp-import-source]')).toBeNull());
  });

  it('导入检查发现稳定 ID 冲突时要求明确选择替换', async () => {
    const user = userEvent.setup();
    const target = portOf();
    render(<McpCenter port={target.port} />);
    await waitFor(() => expect(document.querySelector('[data-mcp-import="true"]')).not.toBeNull());
    await user.click(document.querySelector('[data-mcp-import="true"]')!);
    fireEvent.change(document.querySelector('[data-mcp-import-source]')!, {
      target: { value: '{"mcpServers":{"Remote":{"command":"server"}}}' },
    });
    await user.click(document.querySelector('[data-mcp-import-review="true"]')!);

    const submit = document.querySelector('[data-mcp-import-submit]') as HTMLButtonElement;
    expect(document.querySelector('[data-mcp-import-item="conflict"]')).not.toBeNull();
    expect(submit.disabled).toBe(true);
    await user.click(document.querySelector('[data-mcp-import-replace="true"]')!);
    expect(submit.disabled).toBe(false);
  });

  it('返回修改导入内容时清除旧的替换授权', async () => {
    const user = userEvent.setup();
    const target = portOf();
    render(<McpCenter port={target.port} />);
    await waitFor(() => expect(document.querySelector('[data-mcp-import="true"]')).not.toBeNull());
    await user.click(document.querySelector('[data-mcp-import="true"]')!);
    const source = document.querySelector('[data-mcp-import-source]')!;
    fireEvent.change(source, {
      target: { value: '{"mcpServers":{"Remote":{"command":"server"}}}' },
    });
    await user.click(document.querySelector('[data-mcp-import-review="true"]')!);
    await user.click(document.querySelector('[data-mcp-import-replace="true"]')!);
    await user.click(document.querySelector('[data-mcp-import-back="true"]')!);

    fireEvent.change(document.querySelector('[data-mcp-import-source]')!, {
      target: { value: '{"mcpServers":{"new-service":{"command":"server"}}}' },
    });
    await user.click(document.querySelector('[data-mcp-import-review="true"]')!);
    expect(document.querySelector('[data-mcp-import-item="conflict"]')).toBeNull();
    expect(document.querySelector('[data-mcp-import-replace="true"]')).toBeNull();
    await user.click(document.querySelector('[data-mcp-import-submit="true"]')!);

    await waitFor(() => expect(target.importer).toHaveBeenCalledTimes(1));
    expect(target.importer.mock.calls[0]?.[1]).toBe(false);
  });

  it('导入检查拒绝归一化后重复的稳定 ID', async () => {
    const user = userEvent.setup();
    const target = portOf();
    render(<McpCenter port={target.port} />);
    await waitFor(() => expect(document.querySelector('[data-mcp-import="true"]')).not.toBeNull());
    await user.click(document.querySelector('[data-mcp-import="true"]')!);
    fireEvent.change(document.querySelector('[data-mcp-import-source]')!, {
      target: {
        value:
          '{"mcpServers":{"GitHub Tools":{"command":"first"},"github-tools":{"command":"second"}}}',
      },
    });
    await user.click(document.querySelector('[data-mcp-import-review="true"]')!);

    expect(document.querySelector('[data-mcp-import-error]')).not.toBeNull();
    expect(document.querySelector('[data-mcp-import-review-result="true"]')).toBeNull();
    expect(target.importer).not.toHaveBeenCalled();
  });

  it('导入检查在写入前拒绝无法生成合法稳定 ID 的名称', async () => {
    const user = userEvent.setup();
    const target = portOf();
    render(<McpCenter port={target.port} />);
    await waitFor(() => expect(document.querySelector('[data-mcp-import="true"]')).not.toBeNull());
    await user.click(document.querySelector('[data-mcp-import="true"]')!);
    fireEvent.change(document.querySelector('[data-mcp-import-source]')!, {
      target: { value: '{"mcpServers":{"_foo":{"command":"server"}}}' },
    });
    await user.click(document.querySelector('[data-mcp-import-review="true"]')!);

    expect(document.querySelector('[data-mcp-import-error]')).not.toBeNull();
    expect(document.querySelector('[data-mcp-import-review-result="true"]')).toBeNull();
    expect(target.importer).not.toHaveBeenCalled();
  });

  it('详情页连接测试防止重复提交，并在失败后恢复操作入口', async () => {
    const user = userEvent.setup();
    const target = portOf();
    let reject: ((cause: Error) => void) | undefined;
    target.test.mockImplementationOnce(
      () =>
        new Promise((_resolve, rejectPromise) => {
          reject = rejectPromise;
        }),
    );
    render(<McpCenter port={target.port} />);
    await waitFor(() => expect(document.querySelector('[data-mcp-view="remote"]')).not.toBeNull());
    await user.click(document.querySelector('[data-mcp-view="remote"]')!);

    const retry = document.querySelector('[data-mcp-detail-test="remote"]') as HTMLButtonElement;
    await user.click(retry);
    fireEvent.click(retry);
    expect(retry.getAttribute('aria-busy')).toBe('true');
    expect(retry.disabled).toBe(false);
    expect(target.test).toHaveBeenCalledTimes(1);
    expect(
      (document.querySelector('[data-mcp-detail-edit="remote"]') as HTMLButtonElement).disabled,
    ).toBe(true);
    reject?.(new Error('连接超时'));

    await waitFor(() =>
      expect(document.querySelector('[data-mcp-detail-test-error="remote"]')).not.toBeNull(),
    );
    expect(retry.disabled).toBe(false);
    expect(document.activeElement).toBe(
      document.querySelector('[data-mcp-detail-test-error="remote"]'),
    );
  });

  it('配置导入后忽略此前连接测试晚到的旧结果', async () => {
    const user = userEvent.setup();
    const target = portOf();
    let release: (() => void) | undefined;
    target.test.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve(successfulTest(server));
        }),
    );
    render(<McpCenter port={target.port} />);
    await waitFor(() => expect(document.querySelector('[data-mcp-test="remote"]')).not.toBeNull());
    await user.click(document.querySelector('[data-mcp-test="remote"]')!);
    await user.click(document.querySelector('[data-mcp-import="true"]')!);
    fireEvent.change(document.querySelector('[data-mcp-import-source]')!, {
      target: { value: '{"mcpServers":{"new-service":{"command":"server"}}}' },
    });
    await user.click(document.querySelector('[data-mcp-import-review="true"]')!);
    await user.click(document.querySelector('[data-mcp-import-submit="true"]')!);
    await waitFor(() => expect(document.querySelector('[data-mcp-list="true"]')).not.toBeNull());

    release?.();
    await waitFor(() => expect(target.test).toHaveBeenCalledTimes(1));
    expect(document.querySelector('[data-mcp-test-result]')).toBeNull();
  });

  it('连接发现大量工具时可进入完整工具清单', async () => {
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
            tools: tools.map((name) => ({
              name,
              inputSchema: { type: 'object' },
            })),
            diagnostics: [],
          }),
        }}
      />,
    );
    await waitFor(() => expect(document.querySelector('[data-mcp-test="remote"]')).not.toBeNull());
    await user.click(document.querySelector('[data-mcp-test="remote"]')!);

    await waitFor(() =>
      expect(document.querySelector('[data-mcp-open-tools="remote"]')).not.toBeNull(),
    );
    await user.click(document.querySelector('[data-mcp-open-tools="remote"]')!);
    expect(document.querySelectorAll('[data-mcp-tool]')).toHaveLength(8);
  });

  it('编辑秘密字段时不回填已有值', async () => {
    const user = userEvent.setup();
    render(<McpCenter port={portOf().port} />);
    await editServer(user, 'remote');

    const bearer = document.querySelector('[data-mcp-field="bearer"]') as HTMLInputElement;
    expect(bearer.value).toBe('');
    expect((document.querySelector('[data-mcp-field="url"]') as HTMLInputElement).value).toBe('');
  });

  it('未重新输入已遮罩的 URL 时，保存请求省略该字段以保留原值', async () => {
    const user = userEvent.setup();
    const target = portOf();
    render(<McpCenter port={target.port} />);
    await editServer(user, 'remote');
    await user.click(document.querySelector('[data-mcp-editor-save="true"]')!);

    await waitFor(() => expect(target.upsert).toHaveBeenCalledTimes(1));
    expect(target.upsert.mock.calls[0]?.[0]).not.toHaveProperty('url');
  });

  it('编辑时保留并可更新连接与调用超时', async () => {
    const user = userEvent.setup();
    const target = portOf({ ...server, connectTimeoutMs: 5000, callTimeoutMs: 30000 });
    render(<McpCenter port={target.port} />);
    await editServer(user, 'remote');

    const connect = document.querySelector(
      '[data-mcp-field="connect-timeout"]',
    ) as HTMLInputElement;
    const call = document.querySelector('[data-mcp-field="call-timeout"]') as HTMLInputElement;
    expect(connect.value).toBe('5000');
    expect(call.value).toBe('30000');
    await user.clear(call);
    await user.type(call, '45000');
    await user.click(document.querySelector('[data-mcp-editor-save="true"]')!);

    await waitFor(() => expect(target.upsert).toHaveBeenCalledTimes(1));
    expect(target.upsert.mock.calls[0]?.[0]).toMatchObject({
      connectTimeoutMs: 5000,
      callTimeoutMs: 45000,
    });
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
    await editServer(user, 'local-tool');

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
    target.activate.mockRejectedValueOnce(new Error('RPC unavailable'));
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

  it('编辑器成功保存后仍挂载时恢复操作入口', async () => {
    const user = userEvent.setup();
    render(
      <McpEditor
        state={{
          ...emptyMcpEditor(),
          id: 'local',
          name: '本地服务',
          command: 'node',
        }}
        onClose={() => undefined}
        onSave={async () => undefined}
      />,
    );

    const save = document.querySelector('[data-mcp-editor-save="true"]') as HTMLButtonElement;
    await user.click(save);

    await waitFor(() => expect(save.disabled).toBe(false));
  });
});
