import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AppSettings } from '@/AppSettings.js';
import { SecurityCenter } from '@/SecurityCenter.js';
import { SecurityAuditPane } from '@/SecurityAuditPane.js';
import { initialState } from '@/app-state.js';
import type { SecurityPort } from '@/use-security.js';

afterEach(cleanup);

function securityPort(): SecurityPort {
  const overview: Awaited<ReturnType<SecurityPort['loadOverview']>> = {
    settings: {
      mode: 'standard',
      modeSource: 'workspace-override',
      allowHighRiskPersistentGrants: false,
      auditRetentionDays: 90,
    },
    counts: { allow: 1, deny: 1, external: 1 },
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
    previewPurge: vi.fn(async () => ({
      from: '2026-09-01',
      to: '2026-09-02',
      records: 2,
    })),
    purge: vi.fn(async () => undefined),
  };
}

describe('安全中心', () => {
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
    fireEvent.change(document.querySelector('[aria-label="开始时间"]') as Element, {
      target: { value: '2026-09-01T00:00' },
    });
    fireEvent.change(document.querySelector('[aria-label="结束时间"]') as Element, {
      target: { value: '2026-09-02T23:59' },
    });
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
