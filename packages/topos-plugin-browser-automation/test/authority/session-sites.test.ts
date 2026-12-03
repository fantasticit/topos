import { describe, expect, it } from 'vitest';
import { createSessionSites } from '@/authority/session-sites.js';
import { deferred } from '@test/kernel/support/fake-driver.js';

const A = 'http://127.0.0.1:8001';
const B = 'http://127.0.0.1:8002';

const visit = (sessionId: string, origin: string | null) => ({
  sessionId,
  tabId: 't1',
  url: `${origin ?? 'about:blank'}/`,
  origin,
  phase: 'content' as const,
});

describe('内核闸门只放行正在执行的那次调用获准的站点', () => {
  it('调用之外一律不放行；调用期间只放行获准的站点，结束后收回', async () => {
    const sites = createSessionSites();
    expect(sites.gate(visit('s1', A))).toBe(false);
    const seen = await sites.withGrant('s1', A, async () => ({
      granted: sites.gate(visit('s1', A)),
      otherSite: sites.gate(visit('s1', B)),
      otherSession: sites.gate(visit('s2', A)),
      notWeb: sites.gate(visit('s1', null)),
    }));
    expect(seen).toEqual({ granted: true, otherSite: false, otherSession: false, notWeb: false });
    expect(sites.gate(visit('s1', A))).toBe(false);
  });

  it('没有获准站点的调用拿不到任何页面内容', async () => {
    const sites = createSessionSites();
    const allowed = await sites.withGrant('s1', undefined, async () => [
      sites.gate(visit('s1', A)),
      sites.gate(visit('s1', null)),
    ]);
    expect(allowed).toEqual([false, false]);
  });

  it('调用失败后同样收回放行', async () => {
    const sites = createSessionSites();
    await expect(
      sites.withGrant('s1', A, async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(sites.gate(visit('s1', A))).toBe(false);
    expect(await sites.withGrant('s1', B, async () => sites.gate(visit('s1', B)))).toBe(true);
  });

  it('同一会话的调用排队，后一次不会用到前一次的站点；不同会话互不等待', async () => {
    const sites = createSessionSites();
    const hold = deferred();
    const order: string[] = [];
    const first = sites.withGrant('s1', A, async () => {
      order.push('first-start');
      await hold.promise;
      order.push(`first-sees-a:${String(sites.gate(visit('s1', A)))}`);
    });
    const second = sites.withGrant('s1', B, async () => {
      order.push(`second-sees-a:${String(sites.gate(visit('s1', A)))}`);
      order.push(`second-sees-b:${String(sites.gate(visit('s1', B)))}`);
    });
    await sites.withGrant('s2', B, async () => {
      order.push('other-session');
    });
    hold.release();
    await Promise.all([first, second]);
    expect(order).toEqual([
      'first-start',
      'other-session',
      'first-sees-a:true',
      'second-sees-a:false',
      'second-sees-b:true',
    ]);
  });
});

describe('标签页最近一次看到的站点', () => {
  it('按会话记；列举结果整体替换；会话结束后全部忘掉', () => {
    const sites = createSessionSites();
    sites.observe('s1', { id: 't1', url: `${A}/x`, origin: A });
    sites.observe('s1', { id: 't2', url: 'about:blank', origin: null });
    expect(sites.originOfTab('s1', 't1')).toBe(A);
    expect(sites.originOfTab('s1', 't2')).toBeNull();
    expect(sites.originOfTab('s2', 't1')).toBeUndefined();

    sites.observeAll('s1', [{ id: 't2', url: `${B}/y`, origin: B }]);
    expect(sites.originOfTab('s1', 't1')).toBeUndefined();
    expect(sites.originOfTab('s1', 't2')).toBe(B);

    sites.forgetTab('s1', 't2');
    expect(sites.originOfTab('s1', 't2')).toBeUndefined();

    sites.observe('s1', { id: 't3', url: `${A}/z`, origin: A });
    sites.endSession('s1');
    expect(sites.originOfTab('s1', 't3')).toBeUndefined();
  });
});
