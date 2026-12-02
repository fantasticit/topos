import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { hubAdapter } from '@/hub-adapter.js';
import type { PluginControlContext } from '@topos/plugin-node-api';
import type { HubSource } from '@/hub-types.js';
const source: HubSource = {
  id: 'source',
  name: '来源',
  kind: 'tencent-skillhub',
  baseUrl: 'https://localhost',
  enabled: true,
};
const fixture = (name: string) =>
  JSON.parse(
    readFileSync(new URL(`./fixtures/sample-tencent-${name}.json`, import.meta.url), 'utf8'),
  );
it.each([false, true])(
  '真实列表与公开数组标签形式均兼容（数组：%s），查询参数与毫秒时间保持正确',
  async (arrayTags) => {
    const data = fixture('list');
    if (arrayTags) {
      data.data.skills[1].tags = [];
    }
    const fetch = vi.fn(async (_request: { url: string }) => ({
      status: 200,
      headers: {},
      bytes: Buffer.from(JSON.stringify(data)),
    }));
    const adapter = hubAdapter(
      { home: '/tmp', network: { fetch } } as PluginControlContext,
      source,
    );
    const page = await adapter.list({
      query: '方法',
      category: 'office-efficiency',
      sort: 'updated',
      page: '2',
    });
    expect(page.items).toHaveLength(data.data.skills.length);
    expect(page.items[0]).toMatchObject({
      slug: data.data.skills[0].slug,
      version: data.data.skills[0].version,
      owner: data.data.skills[0].namespace.handle,
      createdAt: data.data.skills[0].created_at,
    });
    const url = new URL(fetch.mock.calls[0]![0].url);
    expect(url.pathname).toBe('/api/skills');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      keyword: '方法',
      category: 'office-efficiency',
      sortBy: 'updated_at',
      order: 'desc',
      pageSize: '24',
      page: '2',
    });
    expect(page.next).toBe('3');
  },
);
it('真实详情保持身份、版本和本地化描述，缺失可选对象不拒绝整条记录', async () => {
  const data = fixture('detail');
  const fetch = async () => ({
    status: 200,
    headers: {},
    bytes: Buffer.from(JSON.stringify(data)),
  });
  const item = await hubAdapter(
    { home: '/tmp', network: { fetch } } as PluginControlContext,
    source,
  ).detail(data.slug);
  expect(item).toMatchObject({
    slug: data.slug,
    owner: data.namespace.handle,
    publisherName: data.owner.displayName,
    version: data.latestVersion.version,
    summary: data.skill.summary_zh,
    createdAt: data.skill.createdAt,
  });
});

it('格式错误与网络失败保留不同的恢复分类', async () => {
  const context = {
    home: '/tmp',
    network: {
      fetch: async () => ({
        status: 200,
        headers: {},
        bytes: Buffer.from('{"code":0,"data":null}'),
      }),
    },
  } as PluginControlContext;
  await expect(hubAdapter(context, source).list({})).rejects.toMatchObject({
    code: 'HUB_RESPONSE_INVALID',
  });
  context.network!.fetch = async () => {
    throw new Error('connection refused');
  };
  await expect(hubAdapter(context, source).list({})).rejects.toMatchObject({
    code: 'HUB_UNREACHABLE',
  });
});
