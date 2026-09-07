import { describe, expect, it } from 'vitest';
import { dispatchControl } from '@/control.js';
import { withHost } from '@/../test/support.js';

describe('安全治理 RPC 边界', () => {
  it('撤销拒绝规则同样需要显式确认', async () => {
    await withHost(async (host) => {
      const rule = {
        id: 'deny-network',
        effect: 'deny' as const,
        scope: 'user' as const,
        enabled: true,
        createdAt: new Date().toISOString(),
        matcher: { kind: 'network' as const, protocol: 'https', host: 'localhost', port: 9443 },
      };
      await host.security.saveRule(rule);
      const response = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'security.rule.delete',
        params: { scope: 'user', ruleId: rule.id },
      });
      expect('error' in response ? response.error.data : undefined).toMatchObject({
        code: 'CONFIRMATION_REQUIRED',
      });
      expect(await host.security.rules()).toEqual([rule]);
    });
  });
  it.each([
    'security.rule.save',
    'security.settings.update',
    'security.rule.delete',
    'security.rule.enable',
  ])('%s 未选择工作区返回可处理的错误', async (method) => {
    await withHost(async (host) => {
      const rule = {
        id: 'rule-1',
        effect: 'allow',
        scope: 'workspace',
        enabled: true,
        createdAt: new Date().toISOString(),
        matcher: { kind: 'quota', resource: 'tokens', max: 10 },
      };
      const response = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method,
        params: { scope: 'workspace', rule, ruleId: rule.id, mode: 'standard', enabled: false },
      });
      expect('error' in response ? response.error.data : undefined).toMatchObject({
        code: 'NO_WORKSPACE',
      });
      expect(await host.security.rules()).toEqual([]);
    });
  });

  it('完整原文导出必须明确确认，CSV 不需要敏感导出确认', async () => {
    await withHost(async (host) => {
      const call = (format: string, confirmed?: boolean) =>
        dispatchControl(host, {
          jsonrpc: '2.0',
          id: 2,
          method: 'security.audit.export',
          params: { format, confirmed },
        });
      const denied = await call('jsonl');
      expect('error' in denied ? denied.error.data : undefined).toMatchObject({
        code: 'CONFIRMATION_REQUIRED',
      });
      expect(await call('csv')).toHaveProperty('result');
      expect(await call('jsonl', true)).toHaveProperty('result');
    });
  });
});
