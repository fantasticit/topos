import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createProcessContext, openWorkspaceContext, userDataDocKey } from '@topos/core';
import type { PluginControlContext } from '@topos/plugin-node-api';
import { afterEach, describe, expect, it, vi } from 'vitest';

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

describe('技能副本与引用的控制链', () => {
  it('副本回执保留来源的真实版本，不以安装日期替代', async () => {
    const env = await setup();
    const source = await env.source();
    const index = JSON.parse(await readFile(path.join(source, 'catalog.json'), 'utf8'));
    index.entries[0].version = '1.2.0';
    await writeFile(path.join(source, 'catalog.json'), JSON.stringify(index));
    const preview = await env.call('skill.import.preview', { source });
    const imported = await env.call('skill.catalog.import', { previewId: preview.previewId });
    expect(
      await env.call('skill.copy.create', {
        resource: imported.items[0]?.resource,
        operationId: 'version-copy',
        name: 'version-copy',
        displayName: '版本副本',
        scope: { kind: 'user' },
      }),
    ).toMatchObject({ declaredVersion: '1.2.0' });
  });
  it('不同操作并发争用同一名称时仅一份副本提交', async () => {
    const env = await setup();
    const { item } = await importCatalog(env);
    const results = await Promise.allSettled(
      ['race-one', 'race-two'].map((operationId) =>
        env.call('skill.copy.create', {
          resource: item.resource,
          operationId,
          name: 'race-copy',
          displayName: '并发副本',
          scope: { kind: 'user' },
        }),
      ),
    );
    expect(results.filter((one) => one.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((one) => one.status === 'rejected')).toMatchObject({
      reason: { code: 'SKILL_NAME_CONFLICT' },
    });
    expect(await readdir(env.runtime.layout.user('u1').dataDir('skills'))).toEqual(['race-copy']);
  });

  it('事务开始后的取消留下可重读取消状态且不发布副本', async () => {
    const env = await setup();
    const { item } = await importCatalog(env);
    const controller = new AbortController();
    const original = env.runtime.docs.write.bind(env.runtime.docs);
    const injected = vi.spyOn(env.runtime.docs, 'write').mockImplementation(async (key, body) => {
      await original(key, body);
      if (body.includes('"status":"pending"')) {
        controller.abort();
      }
    });
    try {
      await expect(
        handleSkillControl({ ...env.context, signal: controller.signal }, 'skill.copy.create', {
          resource: item.resource,
          operationId: 'cancel-in-flight',
          name: 'cancel-in-flight',
          displayName: '取消副本',
          scope: { kind: 'user' },
        }),
      ).rejects.toBeDefined();
    } finally {
      injected.mockRestore();
    }
    expect(
      await env.call('skill.operation.status', { operationId: 'cancel-in-flight' }),
    ).toMatchObject({ status: 'cancelled' });
    expect(await readdir(env.runtime.layout.user('u1').dataDir('skills')).catch(() => [])).toEqual(
      [],
    );
  });
  it('克隆完整快照到工作区，重复操作返回同一身份且不覆盖同名技能', async () => {
    const env = await setup();
    const { item } = await importCatalog(env);
    await env.plant('workspace', '# keep');
    const params = {
      resource: item.resource,
      operationId: 'copy-one',
      name: 'new-guide',
      displayName: '我的方法',
      scope: { kind: 'workspace', workspaceId: 'w1' },
    };
    const first = await env.call('skill.copy.create', params);
    expect(await env.call('skill.copy.create', params)).toEqual(first);
    expect((await env.call('skill.document.read', { resource: first.resource })).body).toBe(
      '# guide\n',
    );
    expect(
      await readFile(
        path.join(env.workspace.scope.dir, 'skills', 'new-guide', 'references', 'notes.md'),
        'utf8',
      ),
    ).toBe('# notes\n');
    await expect(
      env.call('skill.copy.create', { ...params, operationId: 'copy-two', name: 'guide' }),
    ).rejects.toMatchObject({ code: 'SKILL_NAME_CONFLICT' });
    expect(
      await readFile(path.join(env.workspace.scope.dir, 'skills', 'guide', 'skill.md'), 'utf8'),
    ).toBe('# keep');
  });

  it('提交前取消无可发现副本，操作状态可重读', async () => {
    const env = await setup();
    const { item } = await importCatalog(env);
    const controller = new AbortController();
    controller.abort();
    await expect(
      handleSkillControl({ ...env.context, signal: controller.signal }, 'skill.copy.create', {
        resource: item.resource,
        operationId: 'cancelled-copy',
        name: 'cancelled-guide',
        scope: { kind: 'user' },
        displayName: '副本',
      }),
    ).rejects.toBeDefined();
    expect(
      await readdir(env.runtime.layout.user('u1').dataDir('skills')).catch(() => []),
    ).not.toContain('cancelled-guide');
  });

  it('来源引用经节点验证后才调用定义端，使用裁决的签名', async () => {
    const env = await setup();
    const { item } = await importCatalog(env);
    const peer = vi.fn(async () => ({ changed: true, document: { revision: 1, references: [] } }));
    Object.assign(env.context, { peers: { call: peer } });
    await env.call('skill.reference.add', {
      resource: item.resource,
      workspaceId: 'w1',
      definitionId: 'agent-one',
      expectedRevision: 0,
    });
    expect(peer).toHaveBeenCalledWith(
      '@topos/plugin-team',
      'team.references.add',
      {
        workspaceId: 'w1',
        definitionId: 'agent-one',
        expectedRevision: 0,
        reference: {
          snapshot: { digest: item.resource.digest, body: '# guide\n' },
          providerId: '@topos/plugin-skill',
          sourceId: item.resource.sourceId,
          digest: item.resource.digest,
          version: null,
          scope: 'user',
          displayName: item.displayName,
        },
      },
      { signal: undefined },
    );
    await expect(
      env.call('skill.reference.add', {
        resource: { ...item.resource, digest: '0'.repeat(64) },
        workspaceId: 'w1',
        definitionId: 'agent-one',
        expectedRevision: 0,
      }),
    ).rejects.toMatchObject({ code: 'SKILL_RESOURCE_MISSING' });
    expect(peer).toHaveBeenCalledTimes(1);
  });

  it('固定引用解析仅限 peer，返回固定版本的支持文件且无绝对路径', async () => {
    const env = await setup();
    const { item } = await importCatalog(env);
    const params = {
      sourceId: item.resource.sourceId,
      digest: item.resource.digest,
      path: 'references/notes.md',
    };
    await expect(env.call('skill.reference.resolve', params)).rejects.toMatchObject({
      code: 'SKILL_PEER_REQUIRED',
    });
    const answer = await handleSkillControl(
      {
        ...env.context,
        peerCaller: { id: '@topos/plugin-team' } as PluginControlContext['peerCaller'],
      },
      'skill.reference.resolve',
      params,
    );
    expect(answer).toMatchObject({ body: '# notes\n', path: 'references/notes.md' });
    expect(JSON.stringify(answer)).not.toContain(env.home);
  });

  it('未连接远程范围不返回本机数据，缺 peer 不阻断本机目录', async () => {
    const env = await setup();
    expect(await env.call('skill.catalog.list', { scope: 'remote' })).toMatchObject({
      status: 'unconnected',
      items: [],
    });
    await expect(env.call('skill.reference.targets', { workspaceId: 'w1' })).rejects.toMatchObject({
      code: 'SKILL_REFERENCE_UNAVAILABLE',
    });
    expect((await env.call('skill.catalog.list')).items).toHaveLength(1);
  });

  it('当前用户范围不混入工作区覆盖层，副本显示名从真实回执读取', async () => {
    const env = await setup();
    await env.plant('user', '# user');
    await env.plant('workspace', '# workspace');
    expect(
      (await env.call('skill.local.list', { scope: 'user', query: 'guide' })).items,
    ).toMatchObject([{ resource: { origin: 'user' } }]);
    expect(
      (
        await env.call('skill.local.list', {
          scope: 'workspace',
          workspaceId: 'w1',
          query: 'guide',
        })
      ).items,
    ).toMatchObject([{ resource: { origin: 'workspace' } }]);
    const { item } = await importCatalog(env);
    await env.call('skill.copy.create', {
      resource: item.resource,
      operationId: 'display-copy',
      scope: { kind: 'user' },
      name: 'independent',
      displayName: '独立方法',
    });
    expect(
      (await env.call('skill.local.list', { scope: 'user', query: 'independent' })).items,
    ).toMatchObject([
      {
        displayName: '独立方法',
        source: { resource: item.resource, categories: ['research'] },
        categories: ['research'],
      },
    ]);
  });

  it('提交后响应中断，重读事务恢复原身份，重试不生成第二份', async () => {
    const env = await setup();
    const { item } = await importCatalog(env);
    const params = {
      resource: item.resource,
      operationId: 'lost-reply',
      name: 'recovered',
      displayName: '恢复副本',
      scope: { kind: 'user' },
    };
    const original = env.runtime.docs.write.bind(env.runtime.docs);
    const injected = vi.spyOn(env.runtime.docs, 'write').mockImplementation(async (key, body) => {
      if (body.includes('"status":"committed"')) {
        throw new Error('模拟提交回执丢失');
      }
      return original(key, body);
    });
    await expect(env.call('skill.copy.create', params)).rejects.toThrow();
    injected.mockRestore();
    expect(await env.call('skill.operation.status', { operationId: 'lost-reply' })).toMatchObject({
      status: 'committed',
    });
    const recovered = await env.call('skill.copy.create', params);
    expect((await env.call('skill.document.read', { resource: recovered.resource })).body).toBe(
      '# guide\n',
    );
    expect(await readdir(env.runtime.layout.user('u1').dataDir('skills'))).toEqual(['recovered']);
  });

  it('未发布正文的遗留事务被清理，恢复不删除未知目录', async () => {
    const env = await setup();
    const { item } = await importCatalog(env);
    const params = {
      resource: item.resource,
      operationId: 'incomplete',
      name: 'incomplete-copy',
      displayName: '待恢复副本',
      scope: { kind: 'user' },
    };
    await env.call('skill.copy.create', params);
    const key = userDataDocKey('u1', 'skill-catalog', 'operations/incomplete.json');
    const raw = JSON.parse((await env.runtime.docs.read(key)) as string);
    await env.runtime.docs.write(key, JSON.stringify({ ...raw, status: 'pending' }));
    await rm(
      path.join(env.runtime.layout.user('u1').dataDir('skills'), 'incomplete-copy', 'SKILL.md'),
    );
    await env.call('skill.local.list', { scope: 'user' });
    expect(await env.call('skill.operation.status', { operationId: 'incomplete' })).toMatchObject({
      status: 'failed',
    });
    expect(await readdir(env.runtime.layout.user('u1').dataDir('skills'))).toEqual([]);
  });

  it('旧快照固定，副本修改与来源重新导入不更改已有修订', async () => {
    const env = await setup();
    const { item, source } = await importCatalog(env);
    await writeFile(path.join(source, 'guide', 'SKILL.md'), '# version-two');
    const preview = await env.call('skill.import.preview', { source });
    const next = await env.call('skill.catalog.import', { previewId: preview.previewId });
    expect(next.items[0]?.resource.digest).not.toBe(item.resource.digest);
    expect((await env.call('skill.document.read', { resource: item.resource })).body).toBe(
      '# guide\n',
    );
  });

  it('损坏来源索引不可作为空目录覆盖', async () => {
    const env = await setup();
    const key = userDataDocKey('u1', 'skill-catalog', 'sources.json');
    await env.runtime.docs.write(key, '{broken');
    await expect(env.call('skill.catalog.list')).rejects.toMatchObject({
      code: 'SKILL_STATE_INVALID',
    });
    expect(await env.runtime.docs.read(key)).toBe('{broken');
  });

  it('目录包软链拒绝导入，预置来源不能写入', async () => {
    const env = await setup();
    const source = await env.source();
    await symlink(path.join(env.home, 'private'), path.join(source, 'guide', 'link'));
    await expect(env.call('skill.import.preview', { source })).rejects.toMatchObject({
      code: 'SKILL_UNSAFE_PATH',
    });
    const bundled = (await env.call('skill.catalog.list')).items[0];
    const document = await env.call('skill.document.read', { resource: bundled?.resource });
    await expect(
      env.call('skill.document.write', {
        resource: bundled?.resource,
        body: '# changed',
        baseRevision: document.revision,
      }),
    ).rejects.toMatchObject({ code: 'SKILL_READ_ONLY' });
  });

  it('预览到期拒绝提交且不安装任何内容', async () => {
    const env = await setup();
    const source = await env.source();
    const preview = await env.call('skill.import.preview', { source });
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 11 * 60_000);
    try {
      await expect(
        env.call('skill.catalog.import', { previewId: preview.previewId }),
      ).rejects.toMatchObject({ code: 'SKILL_PREVIEW_EXPIRED' });
    } finally {
      clock.mockRestore();
    }
    expect(await readdir(env.runtime.layout.user('u1').dataDir('skills')).catch(() => [])).toEqual(
      [],
    );
  });

  it('篡改事务目标不允许跨用户恢复或删除', async () => {
    const env = await setup();
    const { item } = await importCatalog(env);
    await env.call('skill.copy.create', {
      resource: item.resource,
      operationId: 'foreign-copy',
      name: 'owned-copy',
      displayName: '副本',
      scope: { kind: 'user' },
    });
    const key = userDataDocKey('u1', 'skill-catalog', 'operations/foreign-copy.json');
    const raw = JSON.parse((await env.runtime.docs.read(key)) as string);
    const outside = path.join(env.home, 'unrelated');
    await mkdir(outside);
    await writeFile(path.join(outside, 'keep'), 'unrelated-bytes');
    await env.runtime.docs.write(
      key,
      JSON.stringify({ ...raw, target: outside, status: 'pending' }),
    );
    await expect(
      env.call('skill.operation.status', { operationId: 'foreign-copy' }),
    ).rejects.toMatchObject({ code: 'SKILL_SCOPE_MISMATCH' });
    expect(await readFile(path.join(outside, 'keep'), 'utf8')).toBe('unrelated-bytes');
  });

  it('副本显示名覆盖不会丢失来源声明的头像元数据', async () => {
    const env = await setup();
    const source = await env.source();
    await writeFile(path.join(source, 'guide', 'custom.svg'), '<svg/>');
    await writeFile(
      path.join(source, 'guide', 'skill.json'),
      JSON.stringify({ avatar: 'custom.svg' }),
    );
    const preview = await env.call('skill.import.preview', { source });
    const imported = await env.call('skill.catalog.import', { previewId: preview.previewId });
    await env.call('skill.copy.create', {
      resource: imported.items[0]?.resource,
      operationId: 'avatar-copy',
      name: 'avatar-copy',
      displayName: '自定副本',
      scope: { kind: 'user' },
    });
    const rows = (await handleSkillControl(env.context, 'skill.list', { workspaceId: 'w1' })) as {
      name: string;
      displayName?: string;
      avatar?: { path: string };
    }[];
    expect(rows.find((row) => row.name === 'avatar-copy')).toMatchObject({
      displayName: '自定副本',
      avatar: { path: 'custom.svg' },
    });
  });
});
