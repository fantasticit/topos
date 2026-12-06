/**
 * 用户在别的工具里已有的技能（`~/.claude/skills`、工作区 `.agents/skills`）并进技能列表：
 * 模型取到的与界面列出的是同一份、同名时按 `skill-layers.ts` 的次序定胜负、外部目录只读。
 *
 * 用户主目录经进程上下文的 `homedir` 显式给定，不依赖进程环境。
 */
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createProcessContext, openWorkspaceContext } from '@topos/core';
import type { PluginControlContext } from '@topos/plugin-node-api';
import { afterEach, describe, expect, it } from 'vitest';

import { handleSkillControl } from '@/control.js';
import { workspaceSkillSource } from '@/runtime.js';

const disposals: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const dispose of disposals.splice(0)) {
    await dispose();
  }
});

interface Row {
  readonly name: string;
  readonly origin?: string;
  readonly removable?: boolean;
  readonly resource?: Record<string, unknown>;
}

async function setup() {
  const base = await mkdtemp(path.join(os.tmpdir(), 'topos-skill-external-'));
  const home = path.join(base, 'agent-home');
  const homedir = path.join(base, 'user-home');
  const runtime = createProcessContext({ home, homedir });
  const workspace = await openWorkspaceContext(runtime, { userId: 'u1', workspaceId: 'w1' });
  disposals.push(async () => {
    workspace.dispose();
    runtime.dispose();
    await rm(base, { recursive: true, force: true });
  });
  const context: PluginControlContext = {
    home,
    runtime,
    userId: 'u1',
    workspace: {
      list: async () => [{ id: 'w1', name: 'w1' }],
      rootOf: async () => workspace.scope.root,
      contextOf: async () => workspace,
      deleteFile: async () => undefined,
      renameFile: async () => '',
    },
  };
  const roots = {
    workspace: path.join(workspace.scope.dir, 'skills'),
    agents: path.join(workspace.scope.root, '.agents', 'skills'),
    user: runtime.layout.user('u1').dataDir('skills'),
    claude: path.join(homedir, '.claude', 'skills'),
  };
  const plant = async (layer: keyof typeof roots, name: string, body: string = layer) => {
    await mkdir(path.join(roots[layer], name), { recursive: true });
    await writeFile(path.join(roots[layer], name, 'SKILL.md'), `---\nname: ${name}\n---\n${body}`);
    return path.join(roots[layer], name);
  };
  const call = (method: string, params: Record<string, unknown> = {}) =>
    handleSkillControl(context, method, { workspaceId: 'w1', ...params });
  return { base, workspace, roots, plant, call };
}

describe('外部技能目录并入技能列表', () => {
  it('~/.claude/skills（含链接挂入的）与工作区 .agents/skills 里的技能，模型取得到、管理列表与技能页都列得出', async () => {
    const env = await setup();
    await env.plant('claude', 'from-claude');
    await env.plant('agents', 'from-agents');
    const linked = path.join(env.base, 'elsewhere', 'linked');
    await mkdir(linked, { recursive: true });
    await writeFile(path.join(linked, 'SKILL.md'), '---\nname: linked\n---\n链接');
    await mkdir(env.roots.claude, { recursive: true });
    await symlink(linked, path.join(env.roots.claude, 'linked'), 'dir');

    const source = workspaceSkillSource(env.workspace);
    expect(await source.list()).toEqual(
      expect.arrayContaining(['from-claude', 'from-agents', 'linked']),
    );
    expect(await source.load('from-agents')).toContain('agents');
    expect(await source.load('linked')).toContain('链接');

    const managed = (await env.call('skill.list')) as Row[];
    expect(managed.find((row) => row.name === 'from-claude')).toMatchObject({ origin: 'user' });
    expect(managed.find((row) => row.name === 'from-agents')).toMatchObject({
      origin: 'workspace',
    });
    const page = (await env.call('skill.local.list', { scope: 'workspace' })) as { items: Row[] };
    expect(page.items.find((row) => row.name === 'linked')?.resource).toMatchObject({
      origin: 'user',
    });
    expect(page.items.find((row) => row.name === 'from-agents')?.resource).toMatchObject({
      origin: 'workspace',
    });
  });

  it('同名时：工作区技能目录 > .agents/skills > 用户技能目录 > ~/.claude/skills > 内置', async () => {
    const env = await setup();
    const source = workspaceSkillSource(env.workspace);
    // 与一个内置技能同名，逐层从高到低拿掉，每次生效的都是剩下里最高的那一层。
    const name = 'humanizer';
    const order = ['workspace', 'agents', 'user', 'claude'] as const;
    const dirs = [];
    for (const layer of order) {
      dirs.push(await env.plant(layer, name, `body-of-${layer}`));
    }
    for (const [index, layer] of order.entries()) {
      expect(await source.load(name)).toContain(`body-of-${layer}`);
      const page = (await env.call('skill.local.list', { scope: 'workspace' })) as {
        items: Row[];
      };
      const document = (await env.call('skill.document.read', {
        resource: page.items.find((row) => row.name === name)?.resource,
      })) as { body: string };
      expect(document.body).toContain(`body-of-${layer}`);
      await rm(dirs[index] as string, { recursive: true });
    }
    expect(await source.load(name)).not.toContain('body-of-');
  });

  it('外部目录只读：不可删除、不可写入，文件原样保留', async () => {
    const env = await setup();
    const dir = await env.plant('claude', 'from-claude');
    const managed = (await env.call('skill.list')) as Row[];
    expect(managed.find((row) => row.name === 'from-claude')).not.toHaveProperty('removable');
    await expect(env.call('skill.remove', { name: 'from-claude' })).rejects.toMatchObject({
      code: 'ASSET_NOT_REMOVABLE',
    });

    const page = (await env.call('skill.local.list', { scope: 'user' })) as { items: Row[] };
    const resource = page.items.find((row) => row.name === 'from-claude')?.resource;
    const document = (await env.call('skill.document.read', { resource })) as {
      editable: boolean;
      revision: string;
    };
    expect(document.editable).toBe(false);
    await expect(
      env.call('skill.document.write', {
        resource,
        baseRevision: document.revision,
        body: 'changed',
      }),
    ).rejects.toBeDefined();
    expect(await readFile(path.join(dir, 'SKILL.md'), 'utf8')).toContain('claude');
  });

  it('外部目录压着本插件管理的同名副本时，删除那份副本被拒，因为生效的那一份不会变', async () => {
    const env = await setup();
    await env.plant('agents', 'shadowed');
    const userCopy = await env.plant('user', 'shadowed');
    await expect(env.call('skill.remove', { name: 'shadowed' })).rejects.toMatchObject({
      code: 'ASSET_NOT_REMOVABLE',
    });
    expect(await readFile(path.join(userCopy, 'SKILL.md'), 'utf8')).toContain('user');
  });
});
