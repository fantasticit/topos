import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createProcessContext, openWorkspaceContext } from '@topos/core';
import type { PluginControlContext } from '@topos/plugin-node-api';
import { afterEach, describe, expect, it } from 'vitest';

import { handleSkillControl } from '@/control.js';

const disposals: (() => Promise<void>)[] = [];
interface Reply {
  items: { name: string; resource: Record<string, unknown>; displayName: string }[];
  files: { path: string }[];
  body: string;
  path: string;
  revision: string;
  resource: Record<string, unknown>;
  previewId: string;
  editable: boolean;
  status: string;
}
afterEach(async () => {
  for (const dispose of disposals.splice(0)) {
    await dispose();
  }
});

async function setup(userId = 'u1') {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-skill-library-'));
  const runtime = createProcessContext({ home });
  const workspace = await openWorkspaceContext(runtime, { userId, workspaceId: 'w1' });
  disposals.push(async () => {
    workspace.dispose();
    runtime.dispose();
    await rm(home, { recursive: true, force: true });
  });
  const context: PluginControlContext = {
    home,
    runtime,
    userId,
    workspace: {
      rootOf: async () => workspace.scope.root,
      contextOf: async () => workspace,
      deleteFile: async () => undefined,
      renameFile: async () => '',
    },
  };
  const call = (method: string, params: Record<string, unknown> = {}) =>
    handleSkillControl(context, method, params) as Promise<Reply>;
  const plant = async (origin: 'user' | 'workspace', body: string) => {
    const root =
      origin === 'user'
        ? runtime.layout.user(userId).dataDir('skills')
        : path.join(workspace.scope.dir, 'skills');
    const dir = path.join(root, 'guide');
    await mkdir(path.join(dir, 'references'), { recursive: true });
    await writeFile(path.join(dir, 'skill.md'), body);
    await writeFile(path.join(dir, 'references', 'notes.md'), '# notes\n');
    return { kind: 'local', origin, name: 'guide', workspaceId: 'w1' };
  };
  const source = async () => {
    const dir = path.join(home, 'input');
    await mkdir(path.join(dir, 'guide', 'references'), { recursive: true });
    await writeFile(path.join(dir, 'guide', 'SKILL.md'), '# guide\n');
    await writeFile(path.join(dir, 'guide', 'references', 'notes.md'), '# notes\n');
    await writeFile(
      path.join(dir, 'catalog.json'),
      JSON.stringify({
        version: 1,
        id: 'fixture-catalog',
        title: '测试目录',
        entries: [
          {
            id: 'guide',
            name: 'guide',
            displayName: '测试方法',
            directory: 'guide',
            categories: ['research'],
          },
        ],
      }),
    );
    return dir;
  };
  return { home, runtime, workspace, context, call, plant, source };
}

async function importCatalog(env: Awaited<ReturnType<typeof setup>>) {
  const source = await env.source();
  const preview = await env.call('skill.import.preview', { source });
  const imported = await env.call('skill.catalog.import', { previewId: preview.previewId });
  const item = imported.items[0];
  if (item === undefined) {
    throw new Error('目录注册未返回条目');
  }
  return { source, item };
}

describe('技能资源控制面的真实存储链', () => {
  it('工作区范围缺少工作区身份时拒绝，不悄悄降为用户范围', async () => {
    const env = await setup();
    await expect(env.call('skill.local.list', { scope: 'workspace' })).rejects.toMatchObject({
      code: 'INVALID_PARAMS',
    });
  });

  it('恢复草稿区分源文件冲突与已经保存的旧草稿，不自动覆写', async () => {
    const env = await setup();
    const resource = await env.plant('user', '# original');
    const initial = await env.call('skill.document.read', { resource });
    await env.call('skill.reader.put', {
      resource,
      draft: { baseRevision: initial.revision, body: '# draft' },
    });
    const changed = await env.call('skill.document.write', {
      resource,
      baseRevision: initial.revision,
      body: '# external',
    });
    expect(await env.call('skill.reader.get', { resource })).toMatchObject({
      draft: { recovery: 'conflict', body: '# draft' },
    });
    expect((await env.call('skill.document.read', { resource })).body).toBe('# external');
    await env.call('skill.document.write', {
      resource,
      baseRevision: changed.revision,
      body: '# draft',
    });
    expect(await env.call('skill.reader.get', { resource })).toMatchObject({
      draft: { recovery: 'saved' },
    });
  });

  it('未知用途仍保留条目并提供预览提示，不伪造新分类', async () => {
    const env = await setup();
    const source = await env.source();
    const index = JSON.parse(await readFile(path.join(source, 'catalog.json'), 'utf8'));
    index.entries[0].categories.push('future-category');
    await writeFile(path.join(source, 'catalog.json'), JSON.stringify(index));
    const preview = await env.call('skill.import.preview', { source });
    expect(preview.items[0]).toMatchObject({
      categories: ['research'],
      unrecognizedCategories: ['future-category'],
    });
    await env.call('skill.catalog.import', { previewId: preview.previewId });
    expect((await env.call('skill.catalog.list', { category: 'research' })).items[0]).toMatchObject(
      { unrecognizedCategories: ['future-category'] },
    );
  });
  it('随包目录只有可溯源的自有内置技能，无联网或样本统计', async () => {
    const env = await setup();
    const result = await env.call('skill.catalog.list');
    expect(result.items.map((item) => item.name)).toEqual(['create-topos-plugin']);
    const item = result.items[0];
    if (item === undefined) {
      throw new Error('内置目录缺失');
    }
    expect(item).not.toHaveProperty('downloads');
    expect(item.resource.digest).toMatch(/^[a-f0-9]{64}$/u);
    const document = await env.call('skill.document.read', {
      resource: item.resource,
    });
    expect(document.body.length).toBeGreaterThan(100);
    expect(document.editable).toBe(false);
  });

  it('目录包经预览注册快照，删除外部源后依旧可读并按用途搜索', async () => {
    const env = await setup();
    const { source, item } = await importCatalog(env);
    await rm(source, { recursive: true });
    const filtered = await env.call('skill.catalog.list', { category: 'research', query: 'guide' });
    expect(filtered.items.map((one) => one.resource)).toEqual([item.resource]);
    expect((await env.call('skill.document.read', { resource: item.resource })).body).toBe(
      '# guide\n',
    );
    expect((await env.call('skill.catalog.list', { category: 'knowledge' })).items).toEqual([]);
  });

  it('预览源变更必须重新预览，不注册旧事实', async () => {
    const env = await setup();
    const source = await env.source();
    const preview = await env.call('skill.import.preview', { source });
    await writeFile(path.join(source, 'guide', 'SKILL.md'), '# changed');
    await expect(
      env.call('skill.catalog.import', { previewId: preview.previewId }),
    ).rejects.toMatchObject({ code: 'SKILL_PREVIEW_CHANGED' });
    expect((await env.call('skill.catalog.list', { category: 'research' })).items).toEqual([]);
  });

  it('用户级快照不向其他用户泄露', async () => {
    const env = await setup();
    const { item } = await importCatalog(env);
    await expect(
      handleSkillControl({ ...env.context, userId: 'u2' }, 'skill.document.read', {
        resource: item.resource,
      }),
    ).rejects.toMatchObject({ code: 'SKILL_RESOURCE_MISSING' });
  });

  it('范围和主体不符的工作区句柄被拒绝', async () => {
    const env = await setup();
    const resource = await env.plant('workspace', '# original');
    await expect(
      handleSkillControl({ ...env.context, userId: 'u2' }, 'skill.document.read', {
        resource,
      }),
    ).rejects.toMatchObject({ code: 'SKILL_SCOPE_MISMATCH' });
  });

  it('精确读取用户层与工作区层，保留主文件大小写和完整头信息', async () => {
    const env = await setup();
    const raw = '\uFEFF---\r\nname: guide\r\n---\r\n# user\r\n';
    const user = await env.plant('user', raw);
    const workspace = await env.plant('workspace', '# workspace');
    const document = await env.call('skill.document.read', { resource: user });
    expect(document).toMatchObject({ body: raw, path: 'skill.md', editable: true });
    const result = await env.call('skill.document.write', {
      resource: user,
      path: document.path,
      baseRevision: document.revision,
      body: `${raw}changed`,
    });
    expect(result.revision).not.toBe(document.revision);
    expect((await env.call('skill.document.read', { resource: workspace })).body).toBe(
      '# workspace',
    );
    expect(
      await readdir(path.join(env.runtime.layout.user('u1').dataDir('skills'), 'guide')),
    ).not.toContain('SKILL.md');
  });

  it('文件清单及支持文件读取安全，服务端拒绝支持文件写入', async () => {
    const env = await setup();
    const resource = await env.plant('user', '# guide');
    const listed = await env.call('skill.document.list', { resource });
    expect(listed.files.map((file) => file.path)).toEqual(['references/notes.md', 'skill.md']);
    const doc = await env.call('skill.document.read', { resource, path: 'references/notes.md' });
    expect(doc).toMatchObject({ body: '# notes\n', editable: false });
    await expect(
      env.call('skill.document.write', {
        resource,
        path: doc.path,
        body: '# altered',
        baseRevision: doc.revision,
      }),
    ).rejects.toMatchObject({ code: 'SKILL_READ_ONLY' });
  });

  it.each(['../outside', '/etc/passwd', 'C:/private', 'references\\notes.md'])(
    '拒绝非法文件路径 %s',
    async (file) => {
      const env = await setup();
      const resource = await env.plant('user', '# guide');
      await expect(env.call('skill.document.read', { resource, path: file })).rejects.toMatchObject(
        { code: 'SKILL_UNSAFE_PATH' },
      );
    },
  );

  it('拒绝指向技能根外的软链，清单不遍历它', async () => {
    const env = await setup();
    const resource = await env.plant('user', '# guide');
    const dir = path.join(env.runtime.layout.user('u1').dataDir('skills'), 'guide');
    await writeFile(path.join(env.home, 'private'), 'secret');
    await symlink(path.join(env.home, 'private'), path.join(dir, 'leak'));
    await expect(env.call('skill.document.read', { resource, path: 'leak' })).rejects.toMatchObject(
      { code: 'SKILL_UNSAFE_PATH' },
    );
    expect(
      (await env.call('skill.document.list', { resource })).files.map((f) => f.path),
    ).not.toContain('leak');
  });

  it('两个相同修订的并发写入恰有一个提交', async () => {
    const env = await setup();
    const resource = await env.plant('user', '# original');
    const doc = await env.call('skill.document.read', { resource });
    const results = await Promise.allSettled(
      ['# first', '# second'].map((body) =>
        env.call('skill.document.write', { resource, body, baseRevision: doc.revision }),
      ),
    );
    expect(results.filter((one) => one.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((one) => one.status === 'rejected')).toMatchObject({
      reason: { code: 'SKILL_REVISION_CONFLICT' },
    });
  });

  it('大文件和二进制不伪装为空正文', async () => {
    const env = await setup();
    const resource = await env.plant('user', '# guide');
    const dir = path.join(env.runtime.layout.user('u1').dataDir('skills'), 'guide');
    await writeFile(path.join(dir, 'large.txt'), Buffer.alloc(1024 * 1024 + 1, 65));
    await writeFile(path.join(dir, 'binary'), Buffer.from([0, 255, 1]));
    expect(await env.call('skill.document.read', { resource, path: 'large.txt' })).toMatchObject({
      unavailable: 'too-large',
      editable: false,
    });
    expect(await env.call('skill.document.read', { resource, path: 'binary' })).toMatchObject({
      unavailable: 'binary',
      editable: false,
    });
  });

  it('草稿与阅读位置按完整资源身份隔离，重建服务后可恢复', async () => {
    const env = await setup();
    const user = await env.plant('user', '# user');
    const workspace = await env.plant('workspace', '# workspace');
    const doc = await env.call('skill.document.read', { resource: user });
    await env.call('skill.reader.put', {
      resource: user,
      path: doc.path,
      draft: { baseRevision: doc.revision, body: '# draft' },
      position: { revision: doc.revision, offset: 300, anchor: 'section' },
    });
    const restored = await handleSkillControl({ ...env.context }, 'skill.reader.get', {
      resource: user,
      path: doc.path,
    });
    expect(restored).toMatchObject({ draft: { body: '# draft' }, position: { offset: 300 } });
    expect(await env.call('skill.reader.get', { resource: workspace, path: doc.path })).toEqual({});
    await env.call('skill.reader.discard', { resource: user, path: doc.path });
    expect(
      await env.call('skill.reader.get', { resource: user, path: doc.path }),
    ).not.toHaveProperty('draft');
  });
});

it('本地目录返回当前正文描述，缺少 frontmatter 时返回首段摘要', async () => {
  const env = await setup();
  const resource = await env.plant(
    'user',
    '---\ndescription: >\n  当前文件的说明\n  与适用范围\n---\n# 标题\n\n正文摘要。\n',
  );
  const listed = await env.call('skill.local.list', { scope: 'user' });
  expect(listed.items.find((item) => item.name === 'guide')).toMatchObject({
    description: '当前文件的说明 与适用范围',
    resource: { kind: resource.kind, origin: resource.origin },
  });
  await env.plant(
    'user',
    '# 标题\n\n正文首段，说明实际用途。\n下一行仍属首段。\n\n第二段不进入摘要。',
  );
  const refreshed = await env.call('skill.local.list', { scope: 'user' });
  expect(refreshed.items.find((item) => item.name === 'guide')).toMatchObject({
    description: '正文首段，说明实际用途。 下一行仍属首段。',
  });
});

it('目录图像只来自所选技能内的有界文件，拒绝越界声明', async () => {
  const env = await setup();
  await env.plant('user', '# 技能\n\n真实摘要');
  const root = env.runtime.layout.user('u1').dataDir('skills');
  const image = Buffer.from('真实图像字节');
  await writeFile(path.join(root, 'guide', 'mark.png'), image);
  await writeFile(path.join(root, 'guide', 'skill.json'), JSON.stringify({ avatar: 'mark.png' }));
  const listed = await env.call('skill.local.list', { scope: 'user' });
  expect(listed.items.find((item) => item.name === 'guide')).toMatchObject({
    icon: `data:image/png;base64,${image.toString('base64')}`,
  });
  await writeFile(
    path.join(root, 'guide', 'skill.json'),
    JSON.stringify({ avatar: '../mark.png' }),
  );
  await writeFile(path.join(root, 'mark.png'), image);
  const refreshed = await env.call('skill.local.list', { scope: 'user' });
  expect(refreshed.items.find((item) => item.name === 'guide')).not.toHaveProperty('icon');
});
