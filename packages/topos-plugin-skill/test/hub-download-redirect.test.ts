import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { createPluginNetwork } from '@topos/plugin-node-api/node';
import type { PluginControlContext } from '@topos/plugin-node-api';
import { hubAdapter } from '@/hub-adapter.js';
import type { HubSource } from '@/hub-types.js';
import { makeZip } from '@test/support/archive.js';

const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const source: HubSource = {
  id: 'tencent',
  name: '腾讯 SkillHub',
  kind: 'tencent-skillhub',
  baseUrl: 'https://api.skillhub.cn',
  enabled: true,
};
const cdn = 'https://skillhub-1388575217.cos.accelerate.myqcloud.com/skills/123/guide/1.0.0.zip';

it('腾讯下载经 302 到清单声明的 COS 桶后取得完整 ZIP', async () => {
  const zip = makeZip([{ name: 'SKILL.md', contents: '# 指南\n' }]);
  const fetch = vi.fn(async (url: string) =>
    url === cdn
      ? new Response(new Uint8Array(zip).buffer)
      : new Response(null, { status: 302, headers: { location: cdn } }),
  );
  const context = {
    home: '/tmp',
    network: createPluginNetwork({ hosts: manifest.toposPlugin.network.hosts, fetch }),
  } as PluginControlContext;
  expect(await hubAdapter(context, source).download('guide', '1.0.0')).toEqual(new Uint8Array(zip));
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    'https://api.skillhub.cn/api/v1/download?slug=guide&version=1.0.0',
    cdn,
  ]);
});

it('腾讯下载拒绝未声明的桶并保留重定向拒绝分类', async () => {
  const fetch = vi.fn(
    async () =>
      new Response(null, {
        status: 302,
        headers: { location: cdn.replace('skillhub-1388575217', 'untrusted') },
      }),
  );
  const context = {
    home: '/tmp',
    network: createPluginNetwork({ hosts: manifest.toposPlugin.network.hosts, fetch }),
  } as PluginControlContext;
  await expect(hubAdapter(context, source).download('guide', '1.0.0')).rejects.toMatchObject({
    code: 'NETWORK_REDIRECT_BLOCKED',
  });
  expect(fetch).toHaveBeenCalledOnce();
});
