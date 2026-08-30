import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';
import { isManagedDirectory } from '@/managed-directory.js';

import { withHost } from './support.js';

it('受管路径判定拒绝根目录本身及其父目录', () => {
  const root = path.resolve('managed', 'plugins');

  expect(isManagedDirectory(root, root)).toBe(false);
  expect(isManagedDirectory(root, path.dirname(root))).toBe(false);
});

it('skill.remove 删除用户安装的技能并让清单立即失去它', async () => {
  await withHost(async (host, home) => {
    await host.createWorkspace('w1', 'w1');
    host.selectWorkspace('w1');
    const skillDir = path.join(home, 'skills', 'mapping');
    await mkdir(skillDir, { recursive: true });
    await writeFile(path.join(skillDir, 'SKILL.md'), '# 制图\n', 'utf8');

    const removed = await dispatchControl(host, {
      jsonrpc: '2.0',
      id: 1,
      method: '@topos/plugin-skill.remove',
      params: { name: 'mapping' },
    });
    const listed = await dispatchControl(host, {
      jsonrpc: '2.0',
      id: 2,
      method: '@topos/plugin-skill.list',
      params: {},
    });

    expect(removed).toMatchObject({
      result: { name: 'mapping', origin: 'user', removed: true },
    });
    await expect(readFile(path.join(skillDir, 'SKILL.md'), 'utf8')).rejects.toMatchObject({
      code: 'ENOENT',
    });
    expect(listed).not.toMatchObject({ result: expect.arrayContaining([{ name: 'mapping' }]) });
  });
});

it('skill.list 只把用户和工作区技能标记为可删除', async () => {
  await withHost(async (host, home) => {
    await host.createWorkspace('w1', 'w1');
    host.selectWorkspace('w1');
    const userSkill = path.join(home, 'skills', 'mapping');
    await mkdir(userSkill, { recursive: true });
    await writeFile(path.join(userSkill, 'SKILL.md'), '# 制图\n', 'utf8');

    const listed = (await dispatchControl(host, {
      jsonrpc: '2.0',
      id: 1,
      method: '@topos/plugin-skill.list',
      params: {},
    })) as { result?: readonly Record<string, unknown>[] };

    const mapping = listed.result?.find((item) => item.name === 'mapping');
    const research = listed.result?.find((item) => item.name === 'research');
    expect(mapping).toMatchObject({ name: 'mapping', origin: 'user', removable: true });
    expect(research).toMatchObject({ name: 'research' });
    expect(research).not.toHaveProperty('removable', true);
  });
});
