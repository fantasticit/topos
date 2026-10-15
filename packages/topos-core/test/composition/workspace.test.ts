import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  CompositionError,
  type ProcessContext,
  createProcessContext,
  listWorkspaceIds,
  openWorkspaceContext,
} from '@/composition';
import { WorkspaceBoundaryError, resolveInWorkspace } from '@/scope';

import { dropHome, makeHome } from './support';

/**
 * 组合根的工作区层。
 *
 * 工作区层持有两样东西：清单与沙箱边界。后者不是"一个路径字段"——
 * `scope.root` 就是 `SandboxPolicy.workspaceRoot`，全局只此一份事实，
 * 它必须指向 `<wsid>/files`，把日志、清单与插件资产挡在 agent 可写范围之外。
 */
let home = '';
let runtime: ProcessContext;

beforeEach(async () => {
  home = await makeHome('composition-workspace');
  runtime = createProcessContext({ home });
});

afterEach(async () => {
  runtime.dispose();
  await dropHome(home);
});

describe('组合根/工作区层：清单', () => {
  it('首次打开写出 workspace.json，清单 id 与所在目录一致', async () => {
    const workspace = await openWorkspaceContext(runtime, {
      userId: 'u1',
      workspaceId: 'w1',
      name: '第一个工作区',
    });

    expect(workspace.manifest.id).toBe('w1');
    expect(workspace.manifest.name).toBe('第一个工作区');
    expect(await runtime.docs.exists(workspace.scope.paths.manifest)).toBe(true);
  });

  it('再次打开读回同一份清单，createdAt 不被重写', async () => {
    const first = await openWorkspaceContext(runtime, {
      userId: 'u1',
      workspaceId: 'w1',
      now: new Date('2020-01-01T00:00:00.000Z'),
    });

    const second = await openWorkspaceContext(runtime, {
      userId: 'u1',
      workspaceId: 'w1',
      now: new Date('2030-01-01T00:00:00.000Z'),
    });

    expect(second.manifest.createdAt).toBe(first.manifest.createdAt);
    expect(second.manifest.createdAt).toBe('2020-01-01T00:00:00.000Z');
  });

  it('createIfMissing:false 时不存在即拒绝，且不留下任何文件', async () => {
    const open = openWorkspaceContext(runtime, {
      userId: 'u1',
      workspaceId: 'ghost',
      createIfMissing: false,
    });

    await expect(open).rejects.toBeInstanceOf(CompositionError);
    expect(await runtime.docs.list(runtime.layout.user('u1').workspacesDir)).toEqual([]);
  });

  it('清单是冻结快照：拿到上下文的人改不了工作区身份', async () => {
    const workspace = await openWorkspaceContext(runtime, { userId: 'u1', workspaceId: 'w1' });

    expect(Object.isFrozen(workspace.manifest)).toBe(true);
  });

  it('listWorkspaceIds 经 DocStore.list 枚举命名空间，给出该用户的全部工作区', async () => {
    await openWorkspaceContext(runtime, { userId: 'u1', workspaceId: 'w2' });
    await openWorkspaceContext(runtime, { userId: 'u1', workspaceId: 'w1' });
    await openWorkspaceContext(runtime, { userId: 'u2', workspaceId: 'other' });

    expect(await listWorkspaceIds(runtime, 'u1')).toEqual(['w1', 'w2']);
    expect(await listWorkspaceIds(runtime, 'u3')).toEqual([]);
  });

  it('工作区文件里的同名 workspace.json 造不出一个不存在的工作区', async () => {
    const workspace = await openWorkspaceContext(runtime, { userId: 'u1', workspaceId: 'w1' });
    // agent 可写范围（files/）里放一份同名清单——枚举只认恰好一层之下的那个。
    await runtime.docs.write(path.join(workspace.scope.paths.files, 'workspace.json'), '{}');

    expect(await listWorkspaceIds(runtime, 'u1')).toEqual(['w1']);
  });
});

describe('组合根/工作区层：沙箱边界', () => {
  it('工作区根指向 <wsid>/files，而不是整个工作区目录', async () => {
    const workspace = await openWorkspaceContext(runtime, { userId: 'u1', workspaceId: 'w1' });

    expect(path.basename(workspace.scope.root)).toBe('files');
    expect(workspace.scope.root).toBe(workspace.scope.paths.files);
  });

  it('清单、私有资产、会话日志都在边界之外：agent 改不到自己的真相来源', async () => {
    const workspace = await openWorkspaceContext(runtime, { userId: 'u1', workspaceId: 'w1' });

    for (const outside of ['../workspace.json', '../private-assets', '../sessions']) {
      expect(() => resolveInWorkspace(workspace.scope, outside)).toThrow(WorkspaceBoundaryError);
    }
  });

  it('事件流的根是 <workspace>/sessions：会话日志随工作区走，不是进程级单例', async () => {
    const first = await openWorkspaceContext(runtime, { userId: 'u1', workspaceId: 'w1' });
    const second = await openWorkspaceContext(runtime, { userId: 'u1', workspaceId: 'w2' });

    await first.events.append('s1', [{ type: 'session.started', sessionId: 's1' }]);

    expect(await second.events.lastSeq('s1')).toBe(0);
    expect(await first.events.lastSeq('s1')).toBe(1);
  });
});

describe('组合根/工作区层：生命周期', () => {
  it('进程已 dispose 时打不开工作区，报的是失效而不是某个底层的 ENOENT', async () => {
    runtime.dispose();

    await expect(
      openWorkspaceContext(runtime, { userId: 'u1', workspaceId: 'w1' }),
    ).rejects.toMatchObject({ code: 'CONTEXT_DISPOSED' });
  });
});
