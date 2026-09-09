import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Modal } from 'antd';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AppSettings } from '@/app/composition/AppSettings.js';
import { SecurityCenter } from '@/features/security/ui/SecurityCenter.js';
import { SecurityAuditPane } from '@/features/security/ui/SecurityAuditPane.js';
import { initialState } from '@/app/composition/app-state.js';
import type { SecurityPort } from '@/features/security/model/security-port.js';

afterEach(() => {
  Modal.destroyAll();
  cleanup();
});

function securityPort(): SecurityPort {
  const overview: Awaited<ReturnType<SecurityPort['loadOverview']>> = {
    settings: {
      mode: 'standard',
      modeSource: 'workspace-override',
      allowHighRiskPersistentGrants: false,
      auditRetentionDays: 90,
    },
    counts: { allow: 1, deny: 1, external: 1 },
    userSettings: {
      mode: 'standard',
      modeSource: 'user-default',
      allowHighRiskPersistentGrants: false,
      auditRetentionDays: 90,
    },
    recentBlocked: [],
  };
  const rules: Awaited<ReturnType<SecurityPort['loadRules']>> = [
    {
      id: 'rule-1',
      effect: 'allow',
      scope: 'workspace',
      matcher: { kind: 'path', root: 'D:\\repo\\output', access: 'write' },
      enabled: true,
      createdAt: '2026-09-01T00:00:00.000Z',
      matchCount: 3,
      affectsUnattended: true,
    },
  ];
  const audit: Awaited<ReturnType<SecurityPort['loadAudit']>> = {
    items: [
      {
        id: 'audit-1',
        at: Date.parse('2026-09-03T03:00:00.000Z'),
        type: 'approval.requested',
        workspaceId: 'main',
        sessionId: 'session-1',
        toolName: 'Write',
        resourceKind: 'path',
        actionSummary: '写入工作区外文件',
        targetSummary: 'D:\\outside\\report.txt',
        targetMatcher: { kind: 'path', root: 'D:\\outside', access: 'write' },
        decision: 'approved',
        decisionSource: 'user',
        rawInput: { path: 'D:\\outside\\report.txt' },
        chain: ['强制保护：未命中', '用户批准'],
      },
    ],
    total: 1,
    page: 1,
    pageSize: 50,
  };
  return {
    loadOverview: vi.fn(async () => overview),
    loadRules: vi.fn(async () => rules),
    loadAudit: vi.fn(async () => audit),
    setMode: vi.fn(
      async () =>
        ({
          mode: 'strict',
          modeSource: 'workspace-override',
          allowHighRiskPersistentGrants: false,
          auditRetentionDays: 90,
        }) as Awaited<ReturnType<SecurityPort['setMode']>>,
    ),
    setHighRisk: vi.fn(
      async () =>
        ({
          mode: 'standard',
          modeSource: 'workspace-override',
          allowHighRiskPersistentGrants: true,
          auditRetentionDays: 90,
        }) as Awaited<ReturnType<SecurityPort['setHighRisk']>>,
    ),
    setRuleEnabled: vi.fn(async () => undefined),
    removeRule: vi.fn(async () => undefined),
    saveRule: vi.fn(async () => undefined),
    exportAudit: vi.fn(async () => '{}\n'),
    revealExports: vi.fn(async () => undefined),
    previewPurge: vi.fn(async () => ({
      from: '2026-09-01',
      to: '2026-09-02',
      records: 2,
    })),
    purge: vi.fn(async () => undefined),
  };
}

describe('安全中心', () => {
  it('切换编辑范围不保存，用户默认不同于工作区时可设置为当前工作区有效模式', async () => {
    const user = userEvent.setup();
    const base = securityPort();
    const overview = await base.loadOverview();
    const port = {
      ...base,
      workspaceId: 'workspace-a',
      loadOverview: vi.fn(async () => ({
        ...overview,
        userSettings: {
          ...overview.settings,
          mode: 'autonomous' as const,
          modeSource: 'user-default' as const,
        },
      })),
    };
    render(<SecurityCenter port={port} sandboxMode="workspace-write" />);
    await waitFor(() => expect(document.querySelector('[data-security-overview]')).not.toBeNull());
    await user.click(document.querySelector('[aria-label="审批模式设置范围"]') as Element);
    await user.click(
      document.querySelector('.ant-select-item-option[title="用户默认设置"]') as Element,
    );
    expect(port.setMode).not.toHaveBeenCalled();
    await user.click(document.querySelector('[aria-label="当前工作区审批模式"]') as Element);
    await user.click(document.querySelector('.ant-select-item-option[title="标准"]') as Element);
    await waitFor(() => expect(port.setMode).toHaveBeenCalledWith('user', 'standard'));
    expect(document.querySelector('[data-approval-mode]')?.getAttribute('data-mode')).toBe(
      'standard',
    );
    expect(document.querySelector('[data-approval-mode]')?.getAttribute('data-source')).toBe(
      'workspace-override',
    );
  });
  it('无工作区时修改用户默认，失败可见且原模式保持不变', async () => {
    const user = userEvent.setup();
    const port = securityPort();
    vi.mocked(port.setMode).mockRejectedValue(new Error('store unavailable'));
    const screen = render(<SecurityCenter port={port} sandboxMode="workspace-write" />);
    await waitFor(() => expect(document.querySelector('[data-security-overview]')).not.toBeNull());
    await user.click(document.querySelector('[aria-label="当前工作区审批模式"]') as Element);
    await user.click(document.querySelector('.ant-select-item-option[title="严格"]') as Element);
    await waitFor(() => expect(port.setMode).toHaveBeenCalledWith('user', 'strict'));
    await waitFor(() => expect(screen.getByRole('alert')).not.toBeNull());
    expect(document.querySelector('[data-approval-mode]')?.getAttribute('data-mode')).toBe(
      'standard',
    );
  });
  it('同一审批的多条审计事实筛选后不会残留到其他审批页', async () => {
    const port = securityPort();
    const page = await port.loadAudit();
    const event = page.items[0]!;
    const matching = { ...event, id: 'other-approval' };
    const { rerender } = render(
      <SecurityAuditPane
        port={port}
        onLoad={async () => {}}
        page={{
          ...page,
          total: 4,
          items: [
            { ...event, type: 'execution.resolved' },
            { ...event, type: 'approval.resolved' },
            event,
            matching,
          ],
        }}
      />,
    );
    rerender(
      <SecurityAuditPane
        port={port}
        onLoad={async () => {}}
        page={{ ...page, total: 1, items: [matching] }}
      />,
    );
    expect(
      Array.from(document.querySelectorAll('[data-audit-event]'), (node) =>
        node.getAttribute('data-audit-event'),
      ),
    ).toEqual([matching.id]);
  });
  it('长操作说明与完整目标可从审计详情读取', async () => {
    const port = securityPort();
    const page = await port.loadAudit();
    const event = { ...page.items[0]!, actionSummary: '操作说明'.repeat(80) };
    render(
      <SecurityAuditPane port={port} onLoad={async () => {}} page={{ ...page, items: [event] }} />,
    );
    fireEvent.click(document.querySelector('[data-audit-event]')!);
    expect(document.querySelector('[data-audit-action]')?.textContent).toBe(event.actionSummary);
  });
  it('原文导出取消不提交，最终确认期间不重复请求', async () => {
    const user = userEvent.setup();
    const port = securityPort();
    let complete = (_value: string) => {};
    const pending = new Promise<string>((resolve) => {
      complete = resolve;
    });
    vi.mocked(port.exportAudit).mockReturnValue(pending);
    render(<SecurityCenter port={port} sandboxMode="workspace-write" />);
    await waitFor(() => expect(document.querySelector('[data-security-overview]')).not.toBeNull());
    await user.click(document.querySelector('[data-security-tab="advanced"]') as Element);
    await user.click(document.querySelector('[data-export-jsonl]') as Element);
    await user.click(document.querySelector('.ant-modal-footer .ant-btn-default') as Element);
    expect(port.exportAudit).not.toHaveBeenCalled();
    await user.click(document.querySelector('[data-export-jsonl]') as Element);
    const confirm = document.querySelector('.ant-modal-footer .ant-btn-primary') as Element;
    await user.click(confirm);
    await user.click(confirm);
    const calls = vi.mocked(port.exportAudit).mock.calls.length;
    complete('{}');
    await waitFor(() => expect(document.querySelector('[data-export-jsonl]')).not.toBeNull());
    expect(calls).toBe(1);
    expect(port.exportAudit).toHaveBeenCalledWith('jsonl', true);
  });
  it('只在宿主提供治理端口时出现在设置的数据与安全区域', () => {
    const state = initialState();
    const { rerender } = render(
      <AppSettings scheme={state.scheme} dispatch={() => undefined} security={securityPort()} />,
    );

    expect(document.querySelector('[data-settings-group="data-security"]')).not.toBeNull();
    expect(document.querySelector('[data-settings-pane="security"]')).not.toBeNull();

    rerender(<AppSettings scheme={state.scheme} dispatch={() => undefined} />);
    expect(document.querySelector('[data-settings-pane="security"]')).toBeNull();
  });

  it('概览明确展示审批模式来源与完全访问状态', async () => {
    render(<SecurityCenter port={securityPort()} sandboxMode="danger-full-access" />);

    await waitFor(() => expect(document.querySelector('[data-security-overview]')).not.toBeNull());
    expect(document.querySelector('[data-approval-mode]')?.getAttribute('data-mode')).toBe(
      'standard',
    );
    expect(document.querySelector('[data-approval-mode]')?.getAttribute('data-source')).toBe(
      'workspace-override',
    );
    expect(document.querySelector('[data-full-access-warning]')).not.toBeNull();
    expect(document.querySelector('[data-rule-count="allow"]')?.textContent).toContain('1');
    expect(document.querySelector('[data-current-sandbox]')?.textContent).toContain('完全访问');
    expect(document.querySelector('[aria-label="审批模式设置范围"]')).not.toBeNull();
  });

  it('审批模式可明确修改用户默认或当前工作区覆盖', async () => {
    const user = userEvent.setup();
    const port = securityPort();
    render(<SecurityCenter port={port} sandboxMode="workspace-write" />);
    await waitFor(() => expect(document.querySelector('[data-security-overview]')).not.toBeNull());

    await user.click(document.querySelector('[aria-label="审批模式设置范围"]') as Element);
    await user.click(
      document.querySelector('.ant-select-item-option[title="用户默认设置"]') as Element,
    );
    await user.click(document.querySelector('[aria-label="当前工作区审批模式"]') as Element);
    await user.click(document.querySelector('.ant-select-item-option[title="严格"]') as Element);

    await waitFor(() => expect(port.setMode).toHaveBeenCalledWith('user', 'strict'));
  });

  it('审批规则页可以筛选、停用并撤销规则', async () => {
    const user = userEvent.setup();
    const port = securityPort();
    render(<SecurityCenter port={port} sandboxMode="workspace-write" />);
    await waitFor(() => expect(document.querySelector('[data-security-overview]')).not.toBeNull());

    await user.click(document.querySelector('[data-security-tab="rules"]') as Element);
    await waitFor(() =>
      expect(document.querySelector('[data-approval-rule="rule-1"]')).not.toBeNull(),
    );
    fireEvent.click(document.querySelector('[data-rule-enabled="rule-1"]') as Element);
    await waitFor(() => expect(port.setRuleEnabled).toHaveBeenCalled());

    await user.click(document.querySelector('[data-rule-remove="rule-1"]') as Element);
    await user.click(document.querySelector('.ant-popconfirm-buttons .ant-btn-primary') as Element);
    await waitFor(() => expect(port.removeRule).toHaveBeenCalled());
  });

  it('审计详情默认折叠原始入参并展示裁决链', async () => {
    const user = userEvent.setup();
    render(<SecurityCenter port={securityPort()} sandboxMode="workspace-write" />);
    await waitFor(() => expect(document.querySelector('[data-security-overview]')).not.toBeNull());
    await user.click(document.querySelector('[data-security-tab="audit"]') as Element);
    await waitFor(() =>
      expect(document.querySelector('[data-audit-event="audit-1"]')).not.toBeNull(),
    );

    await user.click(document.querySelector('[data-audit-event="audit-1"]') as Element);
    expect(document.querySelector('[data-audit-chain]')?.textContent).toContain('用户批准');
    expect(document.querySelector('[data-audit-raw]')).toBeNull();
    expect(document.querySelector('[data-audit-create-rule]')?.hasAttribute('disabled')).toBe(true);
    await user.click(document.querySelector('[data-reveal-audit-raw]') as Element);
    expect(document.querySelector('[data-audit-raw]')?.textContent).toContain('report.txt');
  });

  it('审计筛选会把工作区、任务、工具和时间范围一并交给宿主查询', async () => {
    const user = userEvent.setup();
    const port = securityPort();
    render(<SecurityCenter port={port} sandboxMode="workspace-write" />);
    await waitFor(() => expect(document.querySelector('[data-security-overview]')).not.toBeNull());
    await user.click(document.querySelector('[data-security-tab="audit"]') as Element);
    await waitFor(() => expect(document.querySelector('[data-security-audit]')).not.toBeNull());

    fireEvent.change(document.querySelector('[aria-label="工作区"]') as Element, {
      target: { value: 'workspace-b' },
    });
    fireEvent.change(document.querySelector('[aria-label="任务"]') as Element, {
      target: { value: 'session-b' },
    });
    fireEvent.change(document.querySelector('[aria-label="工具"]') as Element, {
      target: { value: 'Bash' },
    });
    await user.type(
      document.querySelector('[aria-label="开始时间"]') as HTMLInputElement,
      '2026-09-01 00:00{enter}',
    );
    await user.type(
      document.querySelector('[aria-label="结束时间"]') as HTMLInputElement,
      '2026-09-02 23:59{enter}',
    );
    await user.click(
      Array.from(document.querySelectorAll('button')).find(
        (button) => button.textContent === '应用筛选',
      ) as Element,
    );

    await waitFor(() =>
      expect(port.loadAudit).toHaveBeenLastCalledWith(
        expect.objectContaining({
          page: 1,
          workspaceId: 'workspace-b',
          sessionId: 'session-b',
          toolName: 'Bash',
          from: Date.parse('2026-09-01T00:00'),
          to: Date.parse('2026-09-02T23:59'),
        }),
      ),
    );
  });

  it('开启高风险长期授权需要在确认弹窗内再次提交', async () => {
    const user = userEvent.setup();
    const port = securityPort();
    render(<SecurityCenter port={port} sandboxMode="workspace-write" />);
    await waitFor(() => expect(document.querySelector('[data-security-overview]')).not.toBeNull());
    await user.click(document.querySelector('[data-security-tab="advanced"]') as Element);
    await user.click(document.querySelector('[data-high-risk-toggle]') as Element);

    expect(port.setHighRisk).not.toHaveBeenCalled();
    await user.click(document.querySelector('[data-confirm-high-risk]') as Element);
    await waitFor(() => expect(port.setHighRisk).toHaveBeenCalledWith(true, true));
  });
});

describe('安全治理结果与归属', () => {
  it.each(['removeRule', 'saveRule'] as const)(
    '%s 失败后保留规则并显示错误，不产生未处理拒绝',
    async (operation) => {
      const user = userEvent.setup();
      const port = securityPort();
      vi.mocked(port[operation]).mockRejectedValue(new Error('governance failed'));
      render(<SecurityCenter port={port} sandboxMode="danger-full-access" />);
      await waitFor(() =>
        expect(document.querySelector('[data-security-overview]')).not.toBeNull(),
      );
      await user.click(document.querySelector('[data-security-tab="rules"]') as Element);
      await waitFor(() =>
        expect(document.querySelector('[data-approval-rule="rule-1"]')).not.toBeNull(),
      );
      expect(document.querySelector('[role="alert"]')).toBeNull();
      const selector = operation === 'removeRule' ? '[data-rule-remove]' : '[data-promote-rule]';
      await user.click(document.querySelector(selector) as Element);
      const confirm =
        operation === 'removeRule'
          ? '.ant-popconfirm .ant-btn-primary'
          : '.ant-modal-confirm-btns .ant-btn-primary';
      await user.click(document.querySelector(confirm) as Element);
      await waitFor(() => expect(port[operation]).toHaveBeenCalledOnce());
      await waitFor(() => expect(document.querySelector('[role="alert"]')).not.toBeNull());
      expect(document.querySelector('[data-approval-rule="rule-1"]')).not.toBeNull();
    },
  );
  it('导出展示宿主落盘路径并支持打开目录，不依赖浏览器下载能力', async () => {
    const user = userEvent.setup();
    const port = { ...securityPort(), revealExports: vi.fn(async () => undefined) };
    const exportedPath = 'C:\\private\\security\\exports\\audit.csv';
    vi.mocked(port.exportAudit).mockResolvedValue(exportedPath);
    render(<SecurityCenter port={port} sandboxMode="danger-full-access" />);
    await waitFor(() => expect(document.querySelector('[data-security-overview]')).not.toBeNull());
    await user.click(document.querySelector('[data-security-tab="advanced"]') as Element);
    await user.click(document.querySelector('[data-export-csv]') as Element);
    await waitFor(() =>
      expect(document.querySelector('[data-security-export-path]')?.textContent).toBe(exportedPath),
    );
    await user.click(document.querySelector('[data-reveal-security-exports]') as Element);
    expect(port.revealExports).toHaveBeenCalledOnce();
  });
  it.each(['main', 'other'] as const)('审计规则只创建到记录所属工作区：%s', async (workspaceId) => {
    const user = userEvent.setup();
    const port = { ...securityPort(), workspaceId };
    const newRule = { ...(await port.loadRules())[0]!, id: 'created-from-audit' };
    vi.mocked(port.saveRule).mockImplementation(async () => {
      vi.mocked(port.loadRules).mockResolvedValue([newRule]);
    });
    render(<SecurityCenter port={port} sandboxMode="workspace-write" />);
    await waitFor(() => expect(document.querySelector('[data-security-overview]')).not.toBeNull());
    await user.click(document.querySelector('[data-security-tab="audit"]') as Element);
    await waitFor(() =>
      expect(document.querySelector('[data-audit-event="audit-1"]')).not.toBeNull(),
    );
    await user.click(document.querySelector('[data-audit-event="audit-1"]') as Element);
    const create = document.querySelector('[data-audit-create-rule]') as HTMLButtonElement;
    if (workspaceId === 'other') {
      expect(create.disabled).toBe(true);
      expect(port.saveRule).not.toHaveBeenCalled();
      return;
    }
    await user.click(create);
    await user.click(document.querySelector('.ant-modal-confirm-btns .ant-btn-primary') as Element);
    await waitFor(() => expect(port.saveRule).toHaveBeenCalledTimes(1));
    await user.click(document.querySelector('.ant-drawer-close') as Element);
    await user.click(document.querySelector('[data-security-tab="rules"]') as Element);
    await waitFor(() =>
      expect(document.querySelector('[data-approval-rule="created-from-audit"]')).not.toBeNull(),
    );
  });
  it('启停失败显示错误，不改原规则，随后可以重试', async () => {
    const user = userEvent.setup();
    const port = securityPort();
    vi.mocked(port.setRuleEnabled).mockRejectedValueOnce(new Error('audit unavailable'));
    const screen = render(<SecurityCenter port={port} sandboxMode="workspace-write" />);
    await waitFor(() => expect(document.querySelector('[data-security-overview]')).not.toBeNull());
    await user.click(document.querySelector('[data-security-tab="rules"]') as Element);
    const toggle = document.querySelector('[data-rule-enabled="rule-1"]') as Element;
    await user.click(toggle);
    await waitFor(() => expect(screen.getByRole('alert')).not.toBeNull());
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    await user.click(toggle);
    await waitFor(() => expect(port.setRuleEnabled).toHaveBeenCalledTimes(2));
  });
});

describe('审批规则页的新建入口（UX-23）', () => {
  /*
   * **Wire 未完成不算完成**：`SecurityRuleCreate` 自己的用例证明得了表单，
   * 证明不了它出现在"审批规则"那一页上、且拿到了高风险开关的真实值。
   */
  it('开了高风险长期授权时，规则页上建得出一条放开整个工具的规则', async () => {
    const port = securityPort();
    const permissive: SecurityPort = {
      ...port,
      loadOverview: async () => {
        const base = await port.loadOverview();
        return {
          ...base,
          settings: { ...base.settings, allowHighRiskPersistentGrants: true },
        };
      },
    };
    const screen = render(<SecurityCenter port={permissive} sandboxMode="workspace-write" />);

    await userEvent.click(await screen.findByRole('button', { name: '审批规则' }));
    await userEvent.type(await screen.findByRole('textbox', { name: '工具' }), 'Bash');
    await userEvent.click(screen.getByRole('button', { name: '保存规则' }));

    await waitFor(() => {
      expect(permissive.saveRule).toHaveBeenCalled();
    });
    expect((permissive.saveRule as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]).toMatchObject({
      matcher: { kind: 'tool', toolId: 'Bash' },
    });
  });

  it('未开启高风险长期授权时，规则页不提供这张表', async () => {
    const screen = render(<SecurityCenter port={securityPort()} sandboxMode="workspace-write" />);

    await userEvent.click(await screen.findByRole('button', { name: '审批规则' }));

    expect(screen.queryByRole('button', { name: '保存规则' })).toBeNull();
  });
});
