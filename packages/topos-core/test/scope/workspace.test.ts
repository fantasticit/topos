import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createNodePathResolver } from '@/node';
import { WorkspaceBoundaryError, isScopeError } from '@/scope/errors';
import { createAgentHomeLayout } from '@/scope/home';
import type { PathResolver } from '@/scope/paths';
import { createLocalDocStore } from '@/store';
import {
  WORKSPACE_MANIFEST_VERSION,
  type ScopeDocStore,
  type WorkspaceManifest,
  createWorkspaceManifest,
  createWorkspaceScope,
  parseWorkspaceManifest,
  readWorkspaceManifest,
  resolveInWorkspace,
  serializeWorkspaceManifest,
  writeWorkspaceManifest,
} from '@/scope/workspace';

const resolver: PathResolver = createNodePathResolver();

/**
 * 内存文档存储：本轮 store 接缝尚未落地，用它顶住消费侧契约。
 * 真 store 就绪后换成适配器，被测代码一行都不用改。
 */
function createMemoryStore(): ScopeDocStore & { readonly entries: Map<string, string> } {
  const entries = new Map<string, string>();
  return {
    entries,
    read: (key) => Promise.resolve(entries.get(key) ?? null),
    write: (key, contents) => {
      entries.set(key, contents);
      return Promise.resolve();
    },
  };
}

const NOW = new Date('2026-08-13T00:00:00.000Z');

describe('scope/workspace workspace.json 读写', () => {
  const layout = createAgentHomeLayout(path.join(path.sep, 'srv', 'topos'));
  const paths = layout.workspace('u1', 'w1');

  it('新建的清单带版本、标识与时间戳', () => {
    const manifest = createWorkspaceManifest({ id: 'w1', name: '演示工作区', now: NOW });

    expect(manifest).toEqual({
      version: WORKSPACE_MANIFEST_VERSION,
      id: 'w1',
      name: '演示工作区',
      createdAt: NOW.toISOString(),
      updatedAt: NOW.toISOString(),
    });
  });

  it('未给名字时退化为工作区标识', () => {
    expect(createWorkspaceManifest({ id: 'w1', now: NOW }).name).toBe('w1');
  });

  it('序列化 → 解析往返不丢字段', () => {
    const manifest = createWorkspaceManifest({
      id: 'w1',
      name: '演示工作区',
      description: '带描述',
      now: NOW,
    });

    expect(parseWorkspaceManifest(serializeWorkspaceManifest(manifest))).toEqual(manifest);
  });

  it('写入后按同一个 key 读回一致的清单', async () => {
    const store = createMemoryStore();
    const manifest = createWorkspaceManifest({ id: 'w1', now: NOW });

    await writeWorkspaceManifest(store, paths, manifest);

    expect([...store.entries.keys()]).toEqual([paths.manifest]);
    expect(await readWorkspaceManifest(store, paths)).toEqual(manifest);
  });

  it('清单不存在时读到 null，而不是抛错', async () => {
    expect(await readWorkspaceManifest(createMemoryStore(), paths)).toBeNull();
  });

  it('清单 id 与所在目录不一致时拒绝写入', async () => {
    const store = createMemoryStore();
    const manifest = createWorkspaceManifest({ id: 'w2', now: NOW });

    await expect(writeWorkspaceManifest(store, paths, manifest)).rejects.toThrow(/w1|w2/);
    expect(store.entries.size).toBe(0);
  });

  it.each([
    ['非法 JSON', '{'],
    ['不是对象', '"just a string"'],
    ['缺 id', JSON.stringify({ version: 1, name: 'x', createdAt: 'a', updatedAt: 'b' })],
    [
      'id 非法段',
      JSON.stringify({ version: 1, id: '../x', name: 'x', createdAt: 'a', updatedAt: 'b' }),
    ],
    [
      '版本不符',
      JSON.stringify({ version: 99, id: 'w1', name: 'x', createdAt: 'a', updatedAt: 'b' }),
    ],
  ])('%s 的清单被拒绝', (_label, raw) => {
    let caught: unknown = null;
    try {
      parseWorkspaceManifest(raw);
    } catch (error) {
      caught = error;
    }

    expect(isScopeError(caught, 'INVALID_WORKSPACE_MANIFEST')).toBe(true);
  });

  it('读到损坏的清单时把错误暴露出来，不静默当作不存在', async () => {
    const store = createMemoryStore();
    await store.write(paths.manifest, '{');

    await expect(readWorkspaceManifest(store, paths)).rejects.toThrow(/清单|manifest/i);
  });

  it('未知字段被丢弃，不带进运行时', () => {
    const raw = JSON.stringify({
      version: WORKSPACE_MANIFEST_VERSION,
      id: 'w1',
      name: 'x',
      createdAt: 'a',
      updatedAt: 'b',
      rogue: 'value',
    });

    expect(parseWorkspaceManifest(raw)).not.toHaveProperty('rogue');
  });
});

describe('scope/workspace 工作区作用域即沙箱边界', () => {
  let home = '';
  let layout = createAgentHomeLayout(path.join(path.sep, 'srv', 'topos'));

  beforeAll(() => {
    home = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'topos-scope-ws-')));
    layout = createAgentHomeLayout(home);
    fs.mkdirSync(path.join(layout.workspace('u1', 'w1').files, 'sub'), { recursive: true });
    fs.mkdirSync(layout.workspace('u1', 'w2').files, { recursive: true });
  });

  afterAll(() => {
    fs.rmSync(home, { recursive: true, force: true });
  });

  it('沙箱边界就是工作区的 files 目录，只有这一份事实', () => {
    const scope = createWorkspaceScope({ layout, userId: 'u1', workspaceId: 'w1', resolver });

    expect(scope.root).toBe(layout.workspace('u1', 'w1').files);
    expect(scope.dir).toBe(layout.workspace('u1', 'w1').dir);
  });

  it('files 目录尚未创建时仍给出确定的边界路径', () => {
    const scope = createWorkspaceScope({ layout, userId: 'u1', workspaceId: 'w9', resolver });

    expect(scope.root).toBe(layout.workspace('u1', 'w9').files);
  });

  it('切换工作区即切换边界：w1 的作用域拒绝 w2 的路径', () => {
    const scopeA = createWorkspaceScope({ layout, userId: 'u1', workspaceId: 'w1', resolver });
    const scopeB = createWorkspaceScope({ layout, userId: 'u1', workspaceId: 'w2', resolver });

    expect(resolveInWorkspace(scopeA, 'sub/a.txt')).toBe(path.join(scopeA.root, 'sub', 'a.txt'));
    expect(() => resolveInWorkspace(scopeA, scopeB.root)).toThrow(WorkspaceBoundaryError);
  });

  it('作用域对象被冻结，边界不可事后改写', () => {
    const scope = createWorkspaceScope({ layout, userId: 'u1', workspaceId: 'w1', resolver });

    expect(() => {
      (scope as unknown as { root: string }).root = home;
    }).toThrow(TypeError);
    expect(scope.root).toBe(layout.workspace('u1', 'w1').files);
  });

  it('非法工作区标识在建作用域时就被拒绝', () => {
    expect(() =>
      createWorkspaceScope({ layout, userId: 'u1', workspaceId: '..', resolver }),
    ).toThrow(/workspaceId/);
  });
});

describe('scope/workspace 清单经真 DocStore 落盘', () => {
  let home = '';

  beforeAll(() => {
    home = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'topos-scope-doc-')));
  });

  afterAll(() => {
    fs.rmSync(home, { recursive: true, force: true });
  });

  it('`createLocalDocStore()` 直接满足 ScopeDocStore，清单真落到盘上并读得回来', async () => {
    // 端口对齐的证据：不写任何适配器，把 store 接缝的实现原样传进来就能用。
    // 对不上就意味着配置类文件只能绕过接缝直接写盘，D4 当场失效。
    const layout = createAgentHomeLayout(home);
    const paths = layout.workspace('u1', 'w1');
    const store = createLocalDocStore({ root: home });
    const manifest = createWorkspaceManifest({ id: 'w1', name: '演示工作区', now: NOW });

    await writeWorkspaceManifest(store, paths, manifest);

    expect(JSON.parse(fs.readFileSync(paths.manifest, 'utf8'))).toEqual(manifest);
    expect(await readWorkspaceManifest(store, paths)).toEqual(manifest);
  });
});

describe('scope/workspace 类型契约', () => {
  it('清单的可选描述缺省时不出现在对象上', () => {
    const manifest: WorkspaceManifest = createWorkspaceManifest({ id: 'w1', now: NOW });

    expect(Object.keys(manifest)).not.toContain('description');
  });
});
