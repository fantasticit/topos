/**
 * 「已授权的网站」的 control：从平台的工具审批规则端口取规则，只交出工作区与任务范围的允许规则，
 * 站点由匹配目标换算；撤销原样转给端口，只认那一行的句柄。端口缺席按读取失败收场。
 */
import { describe, expect, it, vi } from 'vitest';
import type {
  PluginControlContext,
  PluginToolApprovalAccess,
  PluginToolApprovalRule,
} from '@topos/plugin-node-api';
import { createApprovalsControl } from '@/approvals-control.js';
import { SITES_LIST, SITES_METHODS, SITES_REVOKE } from '@/settings-methods.js';

const WORKSPACE = { id: 'w1', name: 'w-name' };

function rule(
  id: string,
  extra: Partial<PluginToolApprovalRule> & Pick<PluginToolApprovalRule, 'scope'>,
): PluginToolApprovalRule {
  return {
    id,
    effect: 'allow',
    matcher: { kind: 'network', protocol: 'https', host: '127.0.0.1', port: 443 },
    toolName: 'browser_automation',
    createdAt: '2026-12-01T00:00:00.000Z',
    workspace: WORKSPACE,
    ...extra,
  };
}

function harness(port: Partial<PluginToolApprovalAccess> | undefined) {
  const control = createApprovalsControl();
  const context = { toolApprovals: port } as unknown as PluginControlContext;
  return (method: string, params: Record<string, unknown> = {}) =>
    control.handle(context, method, params);
}

describe('列出已授权的网站', () => {
  it('只交出工作区与任务范围的允许规则，按授权时间新的在前；站点由目标换算，缺省端口不写出', async () => {
    const call = harness({
      list: async () => [
        rule('old-workspace', { scope: 'workspace', createdAt: '2026-11-01T00:00:00.000Z' }),
        rule('deny', { scope: 'workspace', effect: 'deny' }),
        rule('user', { scope: 'user', workspace: undefined }),
        rule('path', { scope: 'workspace', matcher: { kind: 'path', root: '/', access: 'read' } }),
        rule('untitled', { scope: 'session', session: { id: 's0' } }),
        rule('task', {
          scope: 'session',
          session: { id: 's1', title: 't-title' },
          matcher: { kind: 'network', protocol: 'http', host: 'localhost', port: 3000 },
          createdAt: '2026-12-02T00:00:00.000Z',
        }),
      ],
    });
    expect(await call(SITES_LIST)).toEqual({
      grants: [
        {
          id: 'task',
          site: 'http://localhost:3000',
          scope: { kind: 'task', title: 't-title' },
        },
        {
          id: 'old-workspace',
          site: 'https://127.0.0.1',
          scope: { kind: 'workspace', name: 'w-name' },
        },
      ],
    });
  });

  it('端口缺席（未声明或旧宿主）：以错误收场，不答空列表', async () => {
    await expect(harness(undefined)(SITES_LIST)).rejects.toThrow();
  });

  it('端口读取失败：以错误收场', async () => {
    const call = harness({
      list: async () => {
        throw new Error('replay failed');
      },
    });
    await expect(call(SITES_LIST)).rejects.toThrow();
  });
});

describe('撤销授权', () => {
  it('以给的句柄转给端口，原样答成与不成', async () => {
    const revoke = vi.fn(async (id: string) => id === 'yes');
    const call = harness({ revoke });
    expect(await call(SITES_REVOKE, { id: 'yes' })).toEqual({ revoked: true });
    expect(await call(SITES_REVOKE, { id: 'no' })).toEqual({ revoked: false });
    expect(revoke.mock.calls).toEqual([['yes'], ['no']]);
  });

  it('句柄缺失或不是字符串：拒收，不调端口', async () => {
    const revoke = vi.fn(async () => true);
    const call = harness({ revoke });
    await expect(call(SITES_REVOKE, {})).rejects.toThrow();
    await expect(call(SITES_REVOKE, { id: 7 })).rejects.toThrow();
    await expect(call(SITES_REVOKE, { id: '' })).rejects.toThrow();
    expect(revoke).not.toHaveBeenCalled();
  });

  it('端口缺席：以错误收场', async () => {
    await expect(harness(undefined)(SITES_REVOKE, { id: 'x' })).rejects.toThrow();
  });

  it('两个方法都在这一份 control 上', () => {
    expect([...createApprovalsControl().methods]).toEqual([...SITES_METHODS]);
  });
});
