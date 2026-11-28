import { describe, expect, it } from 'vitest';
import type { PluginControlContext, PluginNetworkResponse } from '@topos/plugin-node-api';
import { hubAdapter } from '@/hub-adapter.js';
import { hubFailure } from '@/hub-http.js';
import type { HubSource } from '@/hub-types.js';

const source: HubSource = {
  id: 'fixture',
  name: '测试来源',
  kind: 'clawhub-compatible',
  baseUrl: 'https://localhost',
  enabled: true,
};
function fixture(reply: unknown, status = 200, headers: Record<string, string> = {}) {
  const urls: URL[] = [];
  const context: PluginControlContext = {
    home: '/tmp',
    network: {
      async fetch(request): Promise<PluginNetworkResponse> {
        urls.push(new URL(request.url));
        return { status, headers, bytes: Buffer.from(JSON.stringify(reply)) };
      },
    },
  };
  return { context, urls };
}
describe('目录协议的分页与失败分类', () => {
  it('空页仍保留不透明续页游标，搜索使用独立接口', async () => {
    const f = fixture({ items: [], nextCursor: 'next-page' });
    const page = await hubAdapter(f.context, source).list({ page: 'previous' });
    expect(page.next).toBe('next-page');
    expect(f.urls[0]?.searchParams.get('cursor')).toBe('previous');
    const search = fixture({ results: [{ slug: 'guide', ownerHandle: 'author' }] });
    await hubAdapter(search.context, source).list({
      query: 'guide',
      category: 'research',
      sort: 'updated',
    });
    expect(search.urls[0]?.pathname).toBe('/api/v1/search');
    expect(search.urls[0]?.searchParams.get('category')).toBe('research');
  });
  it('腾讯按总量决定下一页，不用短页推测结束', async () => {
    const f = fixture({ code: 0, data: { skills: [{ slug: 'guide' }], total: 60 } });
    const adapter = hubAdapter(f.context, { ...source, kind: 'tencent-skillhub' });
    expect((await adapter.list({ page: '2' })).next).toBe('3');
    expect((await adapter.list({ page: '3' })).next).toBeNull();
  });
  it('限流保留等待时间，404 与认证失败独立分类', async () => {
    for (const [status, code] of [
      [429, 'HUB_RATE_LIMITED'],
      [404, 'HUB_NOT_FOUND'],
      [401, 'HUB_AUTH_REQUIRED'],
    ] as const) {
      const f = fixture({}, status, { 'retry-after': '12' });
      try {
        await hubAdapter(f.context, source).detail('guide');
        throw new Error('未拒绝失败响应');
      } catch (error) {
        expect(hubFailure(error)).toMatchObject({ code, retryAfter: '12' });
      }
    }
  });
  it('详情和下载传递发布者限定，防止同名技能串源', async () => {
    const f = fixture({ skill: { slug: 'guide' }, owner: { handle: 'author' } });
    await hubAdapter(f.context, source).detail('guide', 'author');
    await hubAdapter(f.context, source).download('guide', '1.0.0', 'author');
    expect(f.urls.every((url) => url.searchParams.get('ownerHandle') === 'author')).toBe(true);
  });
  it('不合法的列表包装不能被当成成功空态', async () => {
    const f = fixture({ items: null });
    await expect(hubAdapter(f.context, source).list({})).rejects.toMatchObject({
      code: 'HUB_RESPONSE_INVALID',
    });
  });
});
