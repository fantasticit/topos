import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, expect, it } from 'vitest';

import { dispatchControl } from '@/control';
import { ToposHost } from '@/host';
import { readSkillAvatar, skillDisplayOf } from '@/skill-display';
import { workspaceSkillSource } from '@topos/plugin-skill';

let host: ToposHost | undefined;
let home = '';

afterEach(async () => {
  host?.dispose();
  if (home !== '') {
    await rm(home, { recursive: true, force: true });
  }
});

it('工作区覆盖技能后，展示信息不再借用用户级版本', async () => {
  home = await mkdtemp(path.join(os.tmpdir(), 'topos-skill-display-'));
  host = new ToposHost({ home, homedir: home, env: {} });
  await host.createWorkspace('w1', 'w1');
  const workspace = await host.workspaceOf('w1');
  const root = path.join(workspace.scope.paths.skills, 'apple-notes');
  await mkdir(root, { recursive: true });
  await writeFile(path.join(root, 'SKILL.md'), '# 工作区的版本');
  const display = await skillDisplayOf(
    workspaceSkillSource(workspace),
    'apple-notes',
    'w1',
    host.process.pathResolver,
  );
  expect(display).toEqual({});
  await expect(
    readSkillAvatar(
      workspaceSkillSource(workspace),
      'apple-notes',
      '_icon.png',
      host.process.pathResolver,
    ),
  ).rejects.toMatchObject({ code: 'ASSET_MISSING' });
});

it('图片软链越出技能目录时不进入清单，也不能通过头像接口读取', async () => {
  home = await mkdtemp(path.join(os.tmpdir(), 'topos-skill-display-'));
  host = new ToposHost({ home, homedir: home, env: {} });
  await host.createWorkspace('w1', 'w1');
  const workspace = await host.workspaceOf('w1');
  const root = path.join(workspace.scope.paths.skills, 'local-skill');
  await mkdir(root, { recursive: true });
  await writeFile(path.join(root, 'SKILL.md'), '# 正文');
  await writeFile(path.join(home, 'outside.svg'), '<svg/>');
  await symlink(path.join(home, 'outside.svg'), path.join(root, '_icon.svg'));
  const source = workspaceSkillSource(workspace);
  expect(await skillDisplayOf(source, 'local-skill', 'w1', host.process.pathResolver)).toEqual({});
  await expect(
    readSkillAvatar(source, 'local-skill', '_icon.svg', host.process.pathResolver),
  ).rejects.toMatchObject({ code: 'ASSET_MISSING' });
});

it('目录使用技能展示元数据，头像由同一生效来源按需读取', async () => {
  home = await mkdtemp(path.join(os.tmpdir(), 'topos-skill-display-'));
  host = new ToposHost({ home, homedir: home, env: {} });
  await host.createWorkspace('w1', 'w1');
  host.selectWorkspace('w1');
  const dir = path.join(home, 'skills', 'local-skill');
  await mkdir(dir, { recursive: true });
  const metadata = { displayName: '本地技能', description: '用途说明', avatar: '_icon.svg' };
  const image = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"/>';
  await writeFile(
    path.join(dir, 'SKILL.md'),
    '---\nname: local-skill\ndescription: 模型描述\n---\n正文',
  );
  await writeFile(path.join(dir, 'skill.json'), JSON.stringify(metadata));
  await writeFile(path.join(dir, '_icon.svg'), image);
  const listed = await dispatchControl(host, { jsonrpc: '2.0', id: 1, method: 'skill.list' });
  const result = listed as {
    result: { name: string; displayName?: string; description?: string; avatar?: unknown }[];
  };
  const entry = result.result.find((one) => one.name === 'local-skill');
  expect(entry).toMatchObject({
    displayName: metadata.displayName,
    description: metadata.description,
  });
  const avatar = await dispatchControl(host, {
    jsonrpc: '2.0',
    id: 2,
    method: 'skill.avatar',
    params: { workspaceId: 'w1', name: 'local-skill', path: metadata.avatar },
  });
  expect(avatar).toMatchObject({
    result: { mediaType: 'image/svg+xml', bytes: Buffer.from(image).toString('base64') },
  });
  expect(entry?.avatar).toMatchObject({
    workspaceId: 'w1',
    name: 'local-skill',
    path: metadata.avatar,
  });
});

it('未修改的预制技能正文副本继续使用原展示元数据和头像', async () => {
  home = await mkdtemp(path.join(os.tmpdir(), 'topos-skill-display-'));
  host = new ToposHost({ home, homedir: home, env: {} });
  await host.createWorkspace('w1', 'w1');
  host.selectWorkspace('w1');
  const workspace = await host.workspaceOf('w1');
  const list = async () => {
    const response = await dispatchControl(host!, { jsonrpc: '2.0', id: 1, method: 'skill.list' });
    return (
      response as { result: { name: string; avatar?: { path: string }; preset?: true }[] }
    ).result.find((row) => row.name === 'apple-notes')!;
  };
  const original = await list();
  const body = await workspaceSkillSource(workspace).load('apple-notes');
  expect(original.avatar).toBeDefined();
  const root = path.join(workspace.scope.paths.skills, 'apple-notes');
  await mkdir(root, { recursive: true });
  await writeFile(path.join(root, 'SKILL.md'), body!);
  const copied = await list();
  expect(copied).toMatchObject({ ...original, preset: true });
  const avatar = await dispatchControl(host, {
    jsonrpc: '2.0',
    id: 2,
    method: 'skill.avatar',
    params: { workspaceId: 'w1', name: 'apple-notes', path: original.avatar!.path },
  });
  expect(avatar).toHaveProperty('result.bytes');
});

it.each(['正文', '元数据', '头像'])(
  '历史副本包含用户修改时保留原文件与展示来源：%s',
  async (change) => {
    home = await mkdtemp(path.join(os.tmpdir(), 'topos-skill-display-'));
    host = new ToposHost({ home, homedir: home, env: {} });
    await host.createWorkspace('w1', 'w1');
    host.selectWorkspace('w1');
    const workspace = await host.workspaceOf('w1');
    const original = await workspaceSkillSource(workspace).load('apple-notes');
    const body = change === '正文' ? `${original}\n用户修改` : original!;
    const root = path.join(workspace.scope.paths.skills, 'apple-notes');
    await mkdir(root, { recursive: true });
    await writeFile(path.join(root, 'SKILL.md'), body);
    if (change === '元数据') {
      await writeFile(path.join(root, 'skill.json'), '{}');
    }
    if (change === '头像') {
      await writeFile(path.join(root, '_icon.svg'), '<svg/>');
    }
    const response = await dispatchControl(host, { jsonrpc: '2.0', id: 1, method: 'skill.list' });
    const entry = (
      response as { result: { name: string; preset?: true; avatar?: { path: string } }[] }
    ).result.find((row) => row.name === 'apple-notes');
    expect(entry?.preset).toBeUndefined();
    expect(entry?.avatar?.path).toBe(change === '头像' ? '_icon.svg' : undefined);
    expect(await readFile(path.join(root, 'SKILL.md'), 'utf8')).toBe(body);
  },
);
