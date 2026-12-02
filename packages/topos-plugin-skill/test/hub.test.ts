import { mkdtemp, rm, readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createProcessContext, openWorkspaceContext } from '@topos/core';
import type { PluginControlContext, PluginNetworkAccess } from '@topos/plugin-node-api';
import type { HubSkill, HubSource } from '@/hub-types.js';
import { handleSkillControl } from '@/control.js';
import { makeZip } from '@test/support/archive.js';
import tencent from '@test/fixtures/hub/sample-tencent-list.json';
import clawhub from '@test/fixtures/hub/sample-clawhub-list.json';
import namespaceDetail from '@test/fixtures/hub/tencent-namespace-detail.json';

interface Reply {
  readonly sources: HubSource[];
  readonly revision: number;
  readonly items: { name: string }[];
  readonly previewId: string;
  readonly name: string;
  readonly version: string;
}
const dispose: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const fn of dispose.splice(0)) {
    await fn();
  }
});
const body = '---\nname: guide\ndescription: A complete guide\n---\n# Guide\n';
async function setup(namespaceFixture = false) {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-hub-test-'));
  const runtime = createProcessContext({ home });
  const workspace = await openWorkspaceContext(runtime, { userId: 'u1', workspaceId: 'w1' });
  let archive = makeZip([{ name: 'SKILL.md', contents: body }]);
  const requests: URL[] = [];
  const network: PluginNetworkAccess = {
    async fetch(input) {
      const url = new URL(input.url);
      requests.push(url);
      const list = url.hostname === 'api.skillhub.cn' ? tencent : clawhub;
      let value: unknown = list;
      if (namespaceFixture) {
        value =
          url.hostname === 'api.skillhub.cn'
            ? {
                code: 0,
                data: {
                  skills: [
                    {
                      ...namespaceDetail.skill,
                      namespace: namespaceDetail.namespace,
                      ownerName: 'ake',
                      publisher: namespaceDetail.owner,
                    },
                  ],
                  total: 1,
                },
              }
            : {
                items: [
                  {
                    ...namespaceDetail.skill,
                    ownerHandle: 'author',
                    namespace: namespaceDetail.namespace,
                  },
                ],
              };
      }
      if (url.pathname.endsWith('/categories')) {
        value = {
          items: [{ key: 'research', name: '研究' }],
          categories: [{ slug: 'research', label: '研究' }],
        };
      } else if (url.pathname.endsWith('/versions')) {
        value = { versions: [{ version: '1.0.0' }] };
      } else if (namespaceFixture && url.pathname.includes('/skills/')) {
        value =
          url.hostname === 'api.skillhub.cn'
            ? namespaceDetail
            : { ...namespaceDetail, owner: { handle: 'author' } };
      } else if (url.pathname.includes('/skills/')) {
        value = {
          skill: {
            slug: 'guide',
            displayName: 'Guide',
            summary: 'Use it',
            tags: { latest: '1.0.0' },
          },
        };
      }
      return {
        status: 200,
        headers: {},
        bytes: url.pathname.endsWith('/download') ? archive : Buffer.from(JSON.stringify(value)),
      };
    },
  };
  const context: PluginControlContext = {
    home,
    runtime,
    userId: 'u1',
    network,
    workspace: {
      contextOf: async () => workspace,
      rootOf: async () => workspace.scope.root,
      deleteFile: async () => undefined,
      renameFile: async () => '',
    },
  };
  dispose.push(async () => {
    workspace.dispose();
    runtime.dispose();
    await rm(home, { recursive: true, force: true });
  });
  const call = (method: string, params: Record<string, unknown> = {}) =>
    handleSkillControl(context, method, params) as Promise<Reply>;
  return {
    call,
    context,
    runtime,
    requests,
    setArchive(value: Buffer) {
      archive = value;
    },
  };
}
describe('公开来源与本机安装真实控制链', () => {
  it.each(['tencent', 'clawhub'])(
    '来源 %s 的分类、详情、版本与连接测试经公开控制分发',
    async (sourceId) => {
      const env = await setup();
      const input = { sourceId, slug: 'guide', owner: 'author' };
      const taxonomy = (await env.call('skill.hub.categories', input)) as unknown as {
        categories: { id: string }[];
      };
      expect(taxonomy.categories.map((one) => one.id)).toEqual(['research']);
      const detail = (await env.call('skill.hub.detail', input)) as unknown as {
        sourceId: string;
        slug: string;
      };
      expect([detail.sourceId, detail.slug]).toEqual([sourceId, 'guide']);
      const versions = (await env.call('skill.hub.versions', input)) as unknown as {
        versions: string[];
      };
      expect(versions.versions).toEqual(['1.0.0']);
      const listing = await env.call('skill.hub.test', { sourceId });
      expect(listing.items.length).toBeGreaterThan(0);
    },
  );

  it('预设、增改排序、停用与删除在重新读取后保留', async () => {
    const env = await setup();
    const initial = await env.call('skill.hub.sources');
    expect(initial.sources).toHaveLength(2);
    const extra = {
      id: 'internal',
      name: '内部',
      kind: 'clawhub-compatible',
      baseUrl: 'https://localhost',
      enabled: false,
    };
    await env.call('skill.hub.sources.save', {
      expectedRevision: initial.revision,
      sources: [extra, ...initial.sources],
    });
    const saved = await env.call('skill.hub.sources');
    expect(saved.sources[0]).toMatchObject(extra);
    await expect(
      env.call('skill.hub.sources.save', { expectedRevision: initial.revision, sources: [] }),
    ).rejects.toMatchObject({ code: 'HUB_SOURCE_CONFLICT' });
    await env.call('skill.hub.sources.save', {
      expectedRevision: saved.revision,
      sources: saved.sources.slice(1).reverse(),
    });
    expect((await env.call('skill.hub.sources')).sources.map((one) => one.id)).toEqual(
      initial.sources.map((one) => one.id).reverse(),
    );
  });
  it('两个协议使用本地样本，透传搜索、分类和各自分页方式', async () => {
    const env = await setup();
    const a = await env.call('skill.hub.list', {
      sourceId: 'tencent',
      query: 'guide',
      category: 'research',
      page: '2',
    });
    expect(a.items.length).toBeGreaterThan(0);
    expect(env.requests.at(-1)?.searchParams.get('keyword')).toBe('guide');
    expect(env.requests.at(-1)?.searchParams.get('page')).toBe('2');
    const b = await env.call('skill.hub.list', { sourceId: 'clawhub', page: 'cursor-2' });
    expect(b.items.length).toBeGreaterThan(0);
    expect(env.requests.at(-1)?.searchParams.get('cursor')).toBe('cursor-2');
  });
  it('预览不安装，确认后当前用户可读、来源版本保留且可卸载', async () => {
    const env = await setup();
    const preview = await env.call('skill.hub.preview', {
      sourceId: 'clawhub',
      slug: 'guide',
      version: '1.0.0',
    });
    expect((await env.call('skill.hub.installed', { scope: 'user' })).items).toHaveLength(0);
    const receipt = await env.call('skill.hub.install', {
      previewId: preview.previewId,
      scope: 'user',
    });
    expect(receipt.version).toBe('1.0.0');
    const local = await env.call('skill.local.list', { scope: 'user' });
    expect(local.items.some((one) => one.name === receipt.name)).toBe(true);
    expect((await env.call('skill.hub.installed', { scope: 'user' })).items).toHaveLength(1);
    await env.call('skill.hub.uninstall', { name: receipt.name, scope: 'user' });
    expect((await env.call('skill.hub.installed', { scope: 'user' })).items).toHaveLength(0);
  });
  it('恶意路径、缺正文、无效头及超大正文都不安装', async () => {
    const env = await setup();
    for (const entries of [
      [{ name: '../outside.md', contents: body }],
      [{ name: 'readme.md', contents: body }],
      [{ name: 'SKILL.md', contents: '# No frontmatter' }],
      [{ name: 'SKILL.md', contents: `${body}${'x'.repeat(1024 * 1024)}` }],
      [
        { name: 'SKILL.md', contents: body },
        { name: 'run.exe', contents: 'unsafe' },
      ],
    ]) {
      env.setArchive(makeZip(entries));
      await expect(
        env.call('skill.hub.preview', { sourceId: 'clawhub', slug: 'guide', version: '1.0.0' }),
      ).rejects.toThrow();
    }
    expect((await env.call('skill.hub.installed', { scope: 'user' })).items).toHaveLength(0);
  });
  it('工作区安装不写入用户目录；更新拒绝覆盖本机修改', async () => {
    const env = await setup();
    const preview = await env.call('skill.hub.preview', {
      sourceId: 'clawhub',
      slug: 'guide',
      version: '1.0.0',
    });
    const receipt = await env.call('skill.hub.install', {
      previewId: preview.previewId,
      scope: 'workspace',
      workspaceId: 'w1',
    });
    expect((await env.call('skill.hub.installed', { scope: 'user' })).items).toHaveLength(0);
    const dir = (await env.context.workspace!.contextOf!('w1')).scope.dir;
    const target = path.join(dir, 'skills', receipt.name, 'SKILL.md');
    await writeFile(target, `${body}local edit`);
    await expect(
      env.call('skill.hub.install', {
        previewId: preview.previewId,
        scope: 'workspace',
        workspaceId: 'w1',
        update: true,
      }),
    ).rejects.toMatchObject({ code: 'HUB_LOCAL_CHANGED' });
    expect(await readFile(target, 'utf8')).toBe(`${body}local edit`);
  });
});

it('已安装版本可更新，来源删除后仍可查看与卸载本地副本', async () => {
  const env = await setup();
  const first = await env.call('skill.hub.preview', {
    sourceId: 'clawhub',
    slug: 'guide',
    version: '1.0.0',
  });
  const receipt = await env.call('skill.hub.install', {
    previewId: first.previewId,
    scope: 'user',
  });
  env.setArchive(makeZip([{ name: 'SKILL.md', contents: `${body}\n# Updated` }]));
  const second = await env.call('skill.hub.preview', {
    sourceId: 'clawhub',
    slug: 'guide',
    version: '2.0.0',
  });
  expect(
    (
      await env.call('skill.hub.install', {
        previewId: second.previewId,
        scope: 'user',
        update: true,
      })
    ).version,
  ).toBe('2.0.0');
  const sources = await env.call('skill.hub.sources');
  await env.call('skill.hub.sources.save', {
    expectedRevision: sources.revision,
    sources: sources.sources.filter((source) => source.id !== 'clawhub'),
  });
  expect((await env.call('skill.hub.installed', { scope: 'user' })).items).toHaveLength(1);
  await env.call('skill.hub.uninstall', { scope: 'user', name: receipt.name });
  expect((await env.call('skill.hub.installed', { scope: 'user' })).items).toHaveLength(0);
});

it('凭证不写入配置，不允许通过伪造标记将旧凭证转发到新地址', async () => {
  const env = await setup();
  const values = new Map<string, string>();
  const secrets = {
    get: async (key: string) => values.get(key) ?? null,
    set: async (key: string, value: string) => {
      values.set(key, value);
    },
    delete: async (key: string) => {
      values.delete(key);
    },
  };
  const call = (method: string, params: Record<string, unknown> = {}) =>
    handleSkillControl({ ...env.context, secrets }, method, params) as Promise<Reply>;
  let config = await call('skill.hub.sources');
  config = await call('skill.hub.secret', {
    sourceId: 'clawhub',
    token: 'private-token',
    expectedRevision: config.revision,
  });
  const modified = config.sources.map((source) =>
    source.id === 'clawhub' ? { ...source, baseUrl: 'https://localhost', hasToken: false } : source,
  );
  await expect(
    call('skill.hub.sources.save', { sources: modified, expectedRevision: config.revision }),
  ).rejects.toMatchObject({ code: 'HUB_TOKEN_SCOPE_CHANGED' });
  const keys = await env.runtime.docs.list('');
  const contents = await Promise.all(keys.map((key) => env.runtime.docs.read(key)));
  expect(contents.some((value) => value?.includes('private-token'))).toBe(false);
  const other = (await handleSkillControl(
    { ...env.context, userId: 'u2' },
    'skill.hub.sources',
    {},
  )) as Reply;
  expect(other.revision).toBe(0);
});

it('安装中断留下的旧副本在本地目录真实读取入口恢复', async () => {
  const env = await setup();
  const preview = await env.call('skill.hub.preview', {
    sourceId: 'clawhub',
    slug: 'guide',
    version: '1.0.0',
  });
  const receipt = await env.call('skill.hub.install', {
    previewId: preview.previewId,
    scope: 'user',
  });
  const root = env.runtime.layout.user('u1').dataDir('skills');
  const area = path.join(root, '.hub-transaction-interrupted');
  await mkdir(area);
  await writeFile(
    path.join(area, 'transaction.json'),
    JSON.stringify({ name: receipt.name, operationId: 'interrupted' }),
  );
  await rename(path.join(root, receipt.name), path.join(area, 'old'));
  expect(
    (await env.call('skill.local.list', { scope: 'user' })).items.some(
      (one) => one.name === receipt.name,
    ),
  ).toBe(true);
  expect(await readFile(path.join(root, receipt.name, 'SKILL.md'), 'utf8')).toBe(body);
  await expect(readFile(path.join(area, 'transaction.json'))).rejects.toMatchObject({
    code: 'ENOENT',
  });
});

it.each(['tencent', 'clawhub'])(
  '来源 %s 从列表身份贯穿详情、版本、预览与本机安装',
  async (sourceId) => {
    const env = await setup(true);
    const page = (await env.call('skill.hub.list', { sourceId })) as unknown as {
      items: HubSkill[];
    };
    const item = page.items[0]!;
    const owner = sourceId === 'tencent' ? 'ake' : 'author';
    expect(item.owner).toBe(owner);
    const identity = { sourceId, slug: item.slug, owner: item.owner };
    const detail = (await env.call('skill.hub.detail', identity)) as unknown as HubSkill;
    expect([detail.slug, detail.owner]).toEqual([item.slug, owner]);
    if (sourceId === 'tencent') {
      expect(detail.publisherName).toBe(namespaceDetail.owner.displayName);
    }
    const history = (await env.call('skill.hub.versions', identity)) as unknown as {
      versions: string[];
    };
    expect(history.versions).toEqual(['1.0.0']);
    const preview = await env.call('skill.hub.preview', {
      ...identity,
      version: history.versions[0],
    });
    const receipt = await env.call('skill.hub.install', {
      previewId: preview.previewId,
      scope: 'user',
    });
    expect(receipt).toMatchObject({ slug: item.slug, owner, version: '1.0.0' });
    const root = env.runtime.layout.user('u1').dataDir('skills');
    expect(await readFile(path.join(root, receipt.name, 'SKILL.md'), 'utf8')).toBe(body);
    const requests = env.requests.filter(
      (url) => url.pathname.includes('/skills/') || url.pathname.endsWith('/download'),
    );
    expect(requests.length).toBe(4);
    for (const url of requests) {
      expect(url.searchParams.get('ownerHandle')).toBe(sourceId === 'tencent' ? null : owner);
    }
    expect(Object.fromEntries(requests.at(-1)!.searchParams)).toEqual(
      sourceId === 'tencent'
        ? { slug: item.slug, version: '1.0.0' }
        : { slug: item.slug, version: '1.0.0', ownerHandle: owner },
    );
  },
);

it.each(['tencent', 'clawhub'])('来源 %s 拒绝身份不一致的预览且不下载', async (sourceId) => {
  const env = await setup(true);
  await expect(
    env.call('skill.hub.preview', {
      sourceId,
      slug: 'dev-god',
      owner: 'another-publisher',
      version: '1.0.0',
    }),
  ).rejects.toMatchObject({ code: 'HUB_OWNER_MISMATCH' });
  expect(env.requests.some((url) => url.pathname.endsWith('/download'))).toBe(false);
  expect((await env.call('skill.hub.installed', { scope: 'user' })).items).toHaveLength(0);
});
