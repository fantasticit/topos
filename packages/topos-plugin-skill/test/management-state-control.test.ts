import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { ControlError } from '@topos/core/plugin-control';
import { createProcessContext, openWorkspaceContext } from '@topos/core';
import { afterEach, describe, expect, it } from 'vitest';

import { handleSkillControl } from '@/control.js';
import { readSkillState, setSkillEnabled, skillStateKey } from '@/state.js';

const scratch: string[] = [];
afterEach(async () => {
  await Promise.all(scratch.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function setup() {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-skill-state-ctl-'));
  scratch.push(home);
  const runtime = createProcessContext({ home });
  const workspace = await openWorkspaceContext(runtime, { userId: 'u1', workspaceId: 'w1' });
  const others = new Map<string, Awaited<ReturnType<typeof openWorkspaceContext>>>();
  // 平台 list() 只给可见工作区；隐藏工作区仍能 contextOf，但不在清单里。
  const visible = new Set(['w1']);
  const addWorkspace = async (id: string, options: { hidden?: boolean } = {}) => {
    others.set(id, await openWorkspaceContext(runtime, { userId: 'u1', workspaceId: id }));
    if (options.hidden !== true) {
      visible.add(id);
    }
    return path.join(others.get(id)!.scope.dir, 'skills');
  };
  const context = {
    home,
    workspace: {
      list: async () => [...visible].map((id) => ({ id, name: id })),
      rootOf: async () => workspace.scope.root,
      contextOf: async (id: string) => (id === 'w1' ? workspace : others.get(id)!),
      deleteFile: async () => undefined,
      renameFile: async () => '',
    },
  };
  const call = (method: string, params: Record<string, unknown> = {}) =>
    handleSkillControl(context, method, { workspaceId: 'w1', ...params });
  const plant = async (root: string, name: string) => {
    await mkdir(path.join(root, name), { recursive: true });
    await writeFile(path.join(root, name, 'SKILL.md'), `---\nname: ${name}\n---\n正文`);
  };
  return {
    home,
    workspace,
    runtime,
    call,
    addWorkspace,
    plantUser: (name: string) => plant(runtime.layout.user('u1').dataDir('skills'), name),
    plantWorkspace: (name: string) => plant(path.join(workspace.scope.dir, 'skills'), name),
  };
}

async function plantAt(root: string, name: string) {
  await mkdir(path.join(root, name), { recursive: true });
  await writeFile(path.join(root, name, 'SKILL.md'), `---\nname: ${name}\n---\n正文`);
}

type Row = { name: string; enabled?: boolean };

describe('技能启用状态的控制方法', () => {
  it('输入框候选携带与目录同源的头像读取引用', async () => {
    const env = await setup();
    await env.plantWorkspace('example-card');
    await writeFile(
      path.join(env.workspace.scope.dir, 'skills', 'example-card', '_icon.svg'),
      '<svg xmlns="http://www.w3.org/2000/svg"/>',
    );
    const rows = (await env.call('skill.list')) as {
      name: string;
      avatar?: { workspaceId: string; name: string; path: string; revision: string };
    }[];
    const image = (
      (await env.call('skill.composer.list')) as {
        items: {
          id: string;
          image?: { params: { workspaceId: string; name: string; path: string }; revision: string };
        }[];
      }
    ).items.find((item) => item.id === 'example-card')?.image;
    expect(image).toEqual({
      params: { workspaceId: 'w1', name: 'example-card', path: '_icon.svg' },
      revision: rows.find((item) => item.name === 'example-card')?.avatar?.revision,
    });
    const actual = await env.call('skill.avatar', image?.params);
    expect(actual).toMatchObject({ mediaType: 'image/svg+xml' });
  });
  it('输入框候选只列当前工作区已启用的技能', async () => {
    const env = await setup();
    await env.plantWorkspace('workspace-guide');
    await env.call('skill.set-enabled', { name: 'workspace-guide', enabled: false });
    const answer = (await env.call('skill.composer.list')) as {
      items: { id: string; label: string }[];
    };
    expect(answer.items.some((item) => item.id === 'workspace-guide')).toBe(false);
    expect(answer.items.some((item) => item.id === 'humanizer')).toBe(true);
  });
  it('停用与启用经 skill.set-enabled 落到列表的 enabled 字段，并幂等', async () => {
    const env = await setup();

    await expect(
      env.call('skill.set-enabled', { name: 'humanizer', enabled: false }),
    ).resolves.toEqual({
      name: 'humanizer',
      enabled: false,
    });
    await env.call('skill.set-enabled', { name: 'humanizer', enabled: false });
    const rows = (await env.call('skill.list')) as Row[];
    expect(rows.find((row) => row.name === 'humanizer')?.enabled).toBe(false);
    expect(rows.find((row) => row.name === 'minimax-pdf')?.enabled).toBe(true);

    await env.call('skill.set-enabled', { name: 'humanizer', enabled: true });
    expect(
      ((await env.call('skill.list')) as Row[]).find((row) => row.name === 'humanizer')?.enabled,
    ).toBe(true);
  });

  it('工作区来源与用户级来源都可停用', async () => {
    const env = await setup();
    await env.plantWorkspace('ws-skill');
    await env.plantUser('user-skill');

    await env.call('skill.set-enabled', { name: 'ws-skill', enabled: false });
    await env.call('skill.set-enabled', { name: 'user-skill', enabled: false });

    expect(await env.call('skill.state')).toEqual({ disabled: ['user-skill', 'ws-skill'] });
  });

  it('停用一个不存在的技能被拒绝，启用则始终允许（用于清掉残留）', async () => {
    const env = await setup();

    const error = await env
      .call('skill.set-enabled', { name: 'ghost', enabled: false })
      .catch((reason: unknown) => reason);

    expect(error).toBeInstanceOf(ControlError);
    expect((error as ControlError).code).toBe('ASSET_MISSING');
    await expect(env.call('skill.set-enabled', { name: 'ghost', enabled: true })).resolves.toEqual({
      name: 'ghost',
      enabled: true,
    });
  });

  it('enabled 必须是布尔值', async () => {
    const env = await setup();

    const error = await env
      .call('skill.set-enabled', { name: 'humanizer', enabled: 'no' })
      .catch((reason: unknown) => reason);

    expect((error as ControlError).code).toBe('INVALID_PARAMS');
  });

  it('状态文档损坏时 skill.state 报错误且 skill.list 全部按启用呈现', async () => {
    const env = await setup();
    await env.runtime.docs.write(skillStateKey('u1'), '{oops');

    expect(await env.call('skill.state')).toEqual({ disabled: [], error: true });
    expect(((await env.call('skill.list')) as Row[]).every((row) => row.enabled === true)).toBe(
      true,
    );
  });

  it('删除后无同名技能残留：返回 remaining 为空并清掉停用记录', async () => {
    const env = await setup();
    await env.plantUser('mine');
    await env.call('skill.set-enabled', { name: 'mine', enabled: false });

    const result = await env.call('skill.remove', { name: 'mine' });

    expect(result).toMatchObject({ name: 'mine', origin: 'user', removed: true, remaining: null });
    expect((await readSkillState(env.runtime.docs, 'u1')).disabled.has('mine')).toBe(false);
  });

  it('删除后同名内置版本重新生效：remaining 为 builtin，停用记录保留', async () => {
    const env = await setup();
    await env.plantUser('humanizer');
    await setSkillEnabled(env.runtime.docs, 'u1', 'humanizer', false);

    const result = await env.call('skill.remove', { name: 'humanizer' });

    expect(result).toMatchObject({ origin: 'user', remaining: 'builtin' });
    expect((await readSkillState(env.runtime.docs, 'u1')).disabled.has('humanizer')).toBe(true);
  });

  it('另一个可见工作区有同名工作区层技能：删除用户级版本不清停用记录，remaining 仍只报下层', async () => {
    const env = await setup();
    await env.plantUser('dup');
    await plantAt(await env.addWorkspace('w2'), 'dup');
    await setSkillEnabled(env.runtime.docs, 'u1', 'dup', false);

    const result = await env.call('skill.remove', { name: 'dup' });

    expect(result).toMatchObject({ remaining: null });
    expect((await readSkillState(env.runtime.docs, 'u1')).disabled.has('dup')).toBe(true);
  });

  it('所有可见工作区都没有同名技能：清掉停用记录', async () => {
    const env = await setup();
    await env.plantUser('dup');
    await env.addWorkspace('w2');
    await setSkillEnabled(env.runtime.docs, 'u1', 'dup', false);

    await env.call('skill.remove', { name: 'dup' });

    expect((await readSkillState(env.runtime.docs, 'u1')).disabled.has('dup')).toBe(false);
  });

  it('隐藏工作区里的同名技能不算残留', async () => {
    const env = await setup();
    await env.plantUser('dup');
    await plantAt(await env.addWorkspace('w3', { hidden: true }), 'dup');
    await setSkillEnabled(env.runtime.docs, 'u1', 'dup', false);

    await env.call('skill.remove', { name: 'dup' });

    expect((await readSkillState(env.runtime.docs, 'u1')).disabled.has('dup')).toBe(false);
  });

  it('删除工作区版本后用户级同名版本重新生效：remaining 为 user', async () => {
    const env = await setup();
    await env.plantWorkspace('dup');
    await env.plantUser('dup');

    expect(await env.call('skill.remove', { name: 'dup' })).toMatchObject({
      origin: 'workspace',
      remaining: 'user',
    });
  });

  it('skill.list 给可删除的行标出删除后会重新生效的同名下层版本', async () => {
    const env = await setup();
    await env.plantUser('humanizer');
    await env.plantUser('only-user');
    await env.plantWorkspace('dup');
    await env.plantUser('dup');
    await env.plantWorkspace('only-ws');

    const rows = (await env.call('skill.list')) as (Row & { fallback?: string })[];
    const fallbackOf = (name: string) => rows.find((row) => row.name === name)?.fallback;

    expect(fallbackOf('humanizer')).toBe('builtin');
    expect(fallbackOf('dup')).toBe('user');
    expect(fallbackOf('only-user')).toBeUndefined();
    expect(fallbackOf('only-ws')).toBeUndefined();
    expect(fallbackOf('minimax-pdf')).toBeUndefined();
  });
});
