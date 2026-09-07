import { expect, it } from 'vitest';
import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';
import { withHost } from '@/../test/support.js';

const call = (host: ToposHost, method: string, params: Record<string, unknown>) =>
  dispatchControl(host, { jsonrpc: '2.0', id: 1, method: `security.${method}`, params });
const daysAgo = (days: number) =>
  new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);

it('审计筛选同时约束会话、工作区、时间、工具、来源和结论，分页与导出使用同一集合', async () => {
  await withHost(async (host) => {
    const at = Date.now() - 10_000;
    const base = {
      at,
      type: 'approval.resolved' as const,
      actionSummary: '审计筛选夹具',
      workspaceId: 'w',
      sessionId: 's',
      toolName: 'Bash',
      resourceKind: 'path' as const,
      decision: 'approved' as const,
      decisionSource: 'allow-rule' as const,
    };
    await host.security.audit.append({ ...base, id: 'match-1' });
    await host.security.audit.append({ ...base, at: at + 1, id: 'match-2' });
    const changes = [
      { workspaceId: 'other' },
      { sessionId: 'other' },
      { toolName: 'Read' },
      { resourceKind: 'network' as const },
      { decision: 'denied' as const },
      { decisionSource: 'mode-policy' as const },
      { at: at - 1 },
      { at: at + 11 },
    ];
    for (const [index, change] of changes.entries()) {
      await host.security.audit.append({ ...base, ...change, id: `excluded-${index}` });
    }
    const filter = {
      workspaceId: 'w',
      sessionId: 's',
      toolName: 'Bash',
      resourceKind: 'path',
      decision: 'approved',
      decisionSource: 'allow-rule',
      from: at,
      to: at + 10,
    };
    expect(await call(host, 'audit.query', { ...filter, page: 2, pageSize: 1 })).toMatchObject({
      result: { total: 2, page: 2, pageSize: 1, items: [{ id: 'match-1' }] },
    });
    const exported = await call(host, 'audit.export', {
      ...filter,
      format: 'jsonl',
      confirmed: true,
    });
    if ('error' in exported) {
      throw new Error(JSON.stringify(exported.error));
    }
    const content = (exported.result as { content: string }).content;
    expect(content.split('\n').map((line) => (JSON.parse(line) as { id: string }).id)).toEqual([
      'match-2',
      'match-1',
    ]);
  });
});

it('清理必须确认预览数量，只删除选中的完整 UTC 日期并保留清理审计', async () => {
  await withHost(async (host) => {
    const fromDay = daysAgo(3);
    const toDay = daysAgo(2);
    const append = (id: string, day: string) =>
      host.security.audit.append({
        id,
        at: Date.parse(`${day}T12:00:00Z`),
        type: 'approval.requested',
        actionSummary: id,
      });
    await append('selected', fromDay);
    await append('outside', daysAgo(1));
    const range = { fromDay, toDay };
    expect(await call(host, 'audit.purge-preview', range)).toMatchObject({
      result: { records: 1 },
    });
    for (const extra of [
      {},
      { confirmed: true },
      { confirmed: true, expectedRecords: -1 },
      { confirmed: true, expectedRecords: 0.5 },
    ]) {
      expect(await call(host, 'audit.purge', { ...range, ...extra })).toHaveProperty('error');
    }
    await append('arrived-after-preview', toDay);
    expect(
      await call(host, 'audit.purge', { ...range, confirmed: true, expectedRecords: 1 }),
    ).toHaveProperty('error');
    expect((await host.security.audit.query()).items.map((item) => item.id)).toEqual(
      expect.arrayContaining(['selected', 'arrived-after-preview', 'outside']),
    );
    expect(
      await call(host, 'audit.purge', { ...range, confirmed: true, expectedRecords: 2 }),
    ).toHaveProperty('result');
    const remaining = (await host.security.audit.query()).items;
    expect(remaining.map((item) => item.id)).toContain('outside');
    expect(remaining.map((item) => item.id)).not.toContain('selected');
    expect(remaining.map((item) => item.id)).not.toContain('arrived-after-preview');
    expect(remaining.some((item) => item.type === 'audit.cleared')).toBe(true);
  });
});

it('非法筛选、日期和设置参数均拒绝，既有设置保持原值', async () => {
  await withHost(async (host) => {
    const before = await host.security.settings();
    const invalid: [string, Record<string, unknown>][] = [
      ['settings.update', { scope: 'session', mode: 'standard' }],
      ['settings.update', { scope: 'user', mode: 'invalid' }],
      ['settings.update', { scope: 'user', allowHighRiskPersistentGrants: 'yes' }],
      ['settings.update', { scope: 'user', allowHighRiskPersistentGrants: true }],
      ['settings.update', { scope: 'user', auditRetentionDays: Infinity }],
      ['audit.query', { page: '1' }],
      ['audit.query', { from: NaN }],
      ['audit.export', { format: 'xml' }],
      ['audit.purge-preview', { fromDay: 'invalid', toDay: daysAgo(1) }],
      ['audit.purge-preview', { fromDay: daysAgo(1), toDay: daysAgo(2) }],
      ['audit.purge-preview', { fromDay: daysAgo(0), toDay: daysAgo(0) }],
      ['rule.save', { rule: { id: 'incomplete', matcher: { kind: 'path' } } }],
    ];
    for (const [method, params] of invalid) {
      expect(await call(host, method, params)).toHaveProperty('error');
    }
    expect(await host.security.settings()).toEqual(before);
    expect(await host.security.rules()).toEqual([]);
    expect(
      await call(host, 'settings.update', {
        scope: 'user',
        confirmed: true,
        allowHighRiskPersistentGrants: true,
        auditRetentionDays: 30,
      }),
    ).toMatchObject({
      result: { allowHighRiskPersistentGrants: true, auditRetentionDays: 30 },
    });
  });
});

it('确认后的规则启停与撤销真实持久化，取消确认不会改变保护', async () => {
  await withHost(async (host) => {
    const rule = {
      id: 'deny-test',
      scope: 'user',
      effect: 'deny',
      enabled: true,
      createdAt: new Date().toISOString(),
      matcher: { kind: 'network', protocol: 'https', host: 'localhost', port: 9443 },
    };
    expect(await call(host, 'rule.save', { rule })).toMatchObject({ result: { ok: true } });
    const params = { scope: 'user', ruleId: rule.id, enabled: false };
    expect(await call(host, 'rule.enable', params)).toHaveProperty('error');
    expect((await host.security.rules())[0]?.enabled).toBe(true);
    expect(await call(host, 'rule.enable', { ...params, confirmed: true })).toMatchObject({
      result: { enabled: false },
    });
    expect(await call(host, 'rule.delete', { ...params, confirmed: true })).toMatchObject({
      result: { ok: true },
    });
    expect(await host.security.rules()).toEqual([]);
    expect(await call(host, 'rule.delete', { ...params, confirmed: true })).toMatchObject({
      result: { ok: false },
    });
  });
});
