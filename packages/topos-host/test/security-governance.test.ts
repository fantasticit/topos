import path from 'node:path';
import { realpath } from 'node:fs/promises';

import { describe, expect, it, vi } from 'vitest';

import type { ApprovalRule } from '@topos/core';
import { dispatchControl } from '@/control.js';

import { openWorkspace, provisionModel, withHost } from './support.js';

const USER_DENY: ApprovalRule = {
  id: 'deny-secrets',
  effect: 'deny',
  scope: 'user',
  matcher: { kind: 'path', root: path.resolve('/vault'), access: 'read' },
  enabled: true,
  createdAt: '2026-09-04T00:00:00.000Z',
};

describe('治理审计失败关闭', () => {
  it('审计尚未完成时启用状态不可见，成功后才提交', async () => {
    await withHost(async (host) => {
      const rule = { ...USER_DENY, effect: 'allow' as const, enabled: false };
      await host.security.saveRule(rule);
      let entered = () => {};
      let release = () => {};
      const pending = new Promise<void>((resolve) => {
        entered = resolve;
      });
      const resume = new Promise<void>((resolve) => {
        release = resolve;
      });
      const append = host.security.audit.append.bind(host.security.audit);
      const audit = vi
        .spyOn(host.security.audit, 'append')
        .mockImplementationOnce(async (event) => {
          entered();
          await resume;
          return append(event);
        });
      const enabling = host.security.setRuleEnabled(rule.id, 'user', true);
      await pending;
      const beforeCommit = await host.security.rules();
      release();
      await enabling;
      audit.mockRestore();
      expect(beforeCommit).toEqual([rule]);
      expect(await host.security.rules()).toEqual([{ ...rule, enabled: true }]);
    });
  });

  it.each(['disable', 'delete'] as const)('%s 拒绝规则审计失败时保护仍然生效', async (action) => {
    await withHost(async (host) => {
      await host.security.saveRule(USER_DENY);
      const failure = vi
        .spyOn(host.security.audit, 'append')
        .mockRejectedValueOnce(new Error('审计失败'));
      const mutation =
        action === 'disable'
          ? host.security.setRuleEnabled(USER_DENY.id, 'user', false)
          : host.security.deleteRule(USER_DENY.id, 'user');
      await expect(mutation).rejects.toThrow();
      failure.mockRestore();
      expect(await host.security.rules()).toEqual([USER_DENY]);
    });
  });

  it.each(['user', 'workspace'] as const)('切换 %s 自主模式审计失败时保留原模式', async (scope) => {
    await withHost(async (host) => {
      const workspaceId = scope === 'workspace' ? 'workspace-a' : undefined;
      await host.security.writeSettings(workspaceId, scope, { mode: 'strict' });
      const previous = await host.security.settings(workspaceId);
      const failure = vi
        .spyOn(host.security.audit, 'append')
        .mockRejectedValueOnce(new Error('审计失败'));
      await expect(
        host.security.writeSettings(workspaceId, scope, { mode: 'autonomous' }),
      ).rejects.toThrow();
      failure.mockRestore();
      expect(await host.security.settings(workspaceId)).toEqual(previous);
    });
  });

  it('启用允许规则审计失败时，授权必须保持停用', async () => {
    await withHost(async (host) => {
      const rule = { ...USER_DENY, effect: 'allow' as const, enabled: false };
      await host.security.saveRule(rule);
      const failure = vi
        .spyOn(host.security.audit, 'append')
        .mockRejectedValueOnce(new Error('审计失败'));
      await expect(host.security.setRuleEnabled(rule.id, 'user', true)).rejects.toThrow();
      failure.mockRestore();
      expect(await host.security.rules()).toEqual([rule]);
    });
  });
});

describe('中央安全治理存储', () => {
  it('规则变更的审计失败时新授权不能留在存储中', async () => {
    await withHost(async (host) => {
      const failure = vi
        .spyOn(host.security.audit, 'append')
        .mockRejectedValueOnce(new Error('审计失败'));
      await expect(host.security.saveRule({ ...USER_DENY, effect: 'allow' })).rejects.toThrow();
      failure.mockRestore();
      expect(await host.security.rules()).toEqual([]);
    });
  });

  it('撤销迁移的 MCP 授权后重复迁移不能使其复活', async () => {
    await withHost(async (host) => {
      const rule: ApprovalRule = {
        ...USER_DENY,
        id: 'legacy-mcp-revoked',
        scope: 'workspace',
        effect: 'allow',
        matcher: {
          kind: 'external-tool',
          provider: 'mcp',
          service: 'local',
          configDigest: 'a'.repeat(64),
        },
      };
      await host.security.migrateLegacyMcpApprovals('workspace-a', [rule]);
      await host.security.deleteRule(rule.id, 'workspace', 'workspace-a');
      await host.security.migrateLegacyMcpApprovals('workspace-a', [rule]);
      expect(await host.security.rules('workspace-a')).toEqual([]);
    });
  });

  it('中央审计的实际清理周期读取用户设置', async () => {
    await withHost(async (host) => {
      await host.security.writeSettings(undefined, 'user', { auditRetentionDays: 120 });
      await host.security.audit.append({
        id: 'retained-100-days',
        at: Date.now() - 100 * 86_400_000,
        type: 'approval.requested',
        actionSummary: '保留周期测试',
      });
      expect(
        (await host.security.audit.query()).items.some((event) => event.id === 'retained-100-days'),
      ).toBe(true);
    });
  });

  it('缺省标准模式来自用户级，工作区只覆盖模式且规则逐条保存', async () => {
    await withHost(async (host) => {
      await host.security.saveRule(USER_DENY);
      await host.security.writeSettings('workspace-a', 'workspace', { mode: 'strict' });

      await expect(host.security.settings('workspace-a')).resolves.toEqual({
        mode: 'strict',
        modeSource: 'workspace-override',
        allowHighRiskPersistentGrants: false,
        auditRetentionDays: 90,
      });
      await expect(host.security.rules('workspace-a')).resolves.toEqual([USER_DENY]);
    });
  });

  it('中央审计按工作区查询，缺省分页为每页 50 条', async () => {
    await withHost(async (host) => {
      await host.security.audit.append({
        id: 'audit-1',
        at: Date.UTC(2026, 8, 4, 1),
        type: 'approval.resolved',
        workspaceId: 'workspace-a',
        actionSummary: '写入文件',
        decision: 'denied',
        decisionSource: 'deny-rule',
      });

      await expect(
        host.security.audit.query({ workspaceId: 'workspace-a' }),
      ).resolves.toMatchObject({
        total: 1,
        page: 1,
        pageSize: 50,
      });
    });
  });

  it('持久规则在保存前重新解析并规范化路径范围', async () => {
    await withHost(async (host, home) => {
      const target = path.join(
        await realpath(path.dirname(home)),
        'approval-target',
        '..',
        'approval-target',
      );
      await host.security.saveRule({
        ...USER_DENY,
        id: 'normalized-path',
        matcher: { kind: 'path', root: target, access: 'read' },
      });

      const stored = (await host.security.rules()).find((rule) => rule.id === 'normalized-path');

      expect(stored?.matcher).toEqual({
        kind: 'path',
        root: path.resolve(target),
        access: 'read',
      });
    });
  });

  it('控制面公开概览、规则和审计查询，界面不直接读取治理目录', async () => {
    await withHost(async (host) => {
      await host.security.saveRule(USER_DENY);
      const response = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 7,
        method: 'security.overview',
        params: {},
      });

      expect('result' in response ? response.result : undefined).toMatchObject({
        settings: { mode: 'standard', modeSource: 'user-default' },
        counts: { allow: 0, deny: 1 },
      });
    });
  });

  it('模式与规则的创建、启停和撤销都进入中央治理审计', async () => {
    await withHost(async (host) => {
      await host.security.writeSettings(undefined, 'user', { mode: 'autonomous' });
      await host.security.saveRule(USER_DENY);
      await host.security.setRuleEnabled(USER_DENY.id, 'user', false);
      await host.security.deleteRule(USER_DENY.id, 'user');

      const page = await host.security.audit.query({ pageSize: 20 });

      expect(page.items.filter((event) => event.type === 'mode.changed')).toHaveLength(1);
      expect(page.items.filter((event) => event.type === 'rule.mutated')).toHaveLength(3);
      expect(page.items.every((event) => event.targetSummary !== undefined)).toBe(true);
    });
  });

  it('新提交采用的沙箱模式在运行前进入中央审计', async () => {
    await withHost(
      async (host) => {
        await provisionModel(host);
        await openWorkspace(host, 'workspace-a');
        await host.createSession('session-a', 'workspace-a');

        await host.submit('session-a', '检查项目', 'danger-full-access');

        const page = await host.security.audit.query({ workspaceId: 'workspace-a', pageSize: 20 });
        expect(page.items).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              type: 'sandbox.changed',
              sessionId: 'session-a',
              targetSummary: 'danger-full-access',
            }),
          ]),
        );
      },
      { driver: async () => undefined },
    );
  });

  it('控制面拒绝未经二次确认的全局允许和停用拒绝规则', async () => {
    await withHost(async (host) => {
      const globalAllow: ApprovalRule = {
        ...USER_DENY,
        id: 'allow-vault',
        effect: 'allow',
      };
      const create = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 8,
        method: 'security.rule.save',
        params: { rule: globalAllow },
      });
      expect('error' in create ? create.error.data : undefined).toEqual({
        code: 'CONFIRMATION_REQUIRED',
      });

      await host.security.saveRule(USER_DENY);
      const disable = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 9,
        method: 'security.rule.enable',
        params: { ruleId: USER_DENY.id, scope: 'user', enabled: false },
      });
      expect('error' in disable ? disable.error.data : undefined).toEqual({
        code: 'CONFIRMATION_REQUIRED',
      });
    });
  });
});
