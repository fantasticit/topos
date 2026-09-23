import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';
import { isManagedDirectory, removeManagedDirectory } from '@/asset-remove-rpc.js';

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
      method: 'skill.remove',
      params: { name: 'mapping' },
    });
    const listed = await dispatchControl(host, {
      jsonrpc: '2.0',
      id: 2,
      method: 'skill.list',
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
      method: 'skill.list',
      params: {},
    })) as { result?: readonly Record<string, unknown>[] };

    const mapping = listed.result?.find((item) => item.name === 'mapping');
    const research = listed.result?.find((item) => item.name === 'humanizer');
    expect(mapping).toMatchObject({ name: 'mapping', origin: 'user', removable: true });
    expect(research).toMatchObject({ name: 'humanizer' });
    expect(research).not.toHaveProperty('removable', true);
  });
});

/**
 * **递归删除只许落在受管根目录里。**
 *
 * `skill.remove` 收到的是一个名字，删的却是一整个目录树。名字到目录之间隔着来源那一层
 * （`dirOf`），而来源可以指到别处去——软链、被改过的技能目录、装到别处的第三方来源。
 * 判定坏掉时不会有任何提示：一次"删掉了这个技能"背后是一次落在受管目录之外的
 * `rm -r`。所以判据落在**那个目录还在不在**，不落在有没有抛。
 */
it('受管目录之外的路径拒绝递归删除，目标原样留在盘上', async () => {
  await withHost(async (_host, home) => {
    const managed = path.join(home, 'skills');
    const outside = path.join(home, 'not-managed');
    await mkdir(outside, { recursive: true });
    await writeFile(path.join(outside, 'keep.txt'), '别删我\n', 'utf8');

    await expect(removeManagedDirectory(managed, outside)).rejects.toBeInstanceOf(Error);

    expect(await readFile(path.join(outside, 'keep.txt'), 'utf8')).toBe('别删我\n');
  });
});

/**
 * **删不掉的东西要当场说出来。**
 *
 * 随应用分发的内置技能不属于任何一个可写层，删除请求只能被拒。回一个"成功"是最坏的
 * 结局：清单下一次刷新时它还在，用户会认为这个产品的删除按钮时灵时不灵。
 */
it('随应用提供的内置技能删不掉，且请求被明确拒绝', async () => {
  await withHost(async (host) => {
    await host.createWorkspace('w1', 'w1');
    host.selectWorkspace('w1');

    const refused = await dispatchControl(host, {
      jsonrpc: '2.0',
      id: 1,
      method: 'skill.remove',
      params: { name: 'humanizer' },
    });
    expect(refused).toHaveProperty('error');

    const listed = (await dispatchControl(host, {
      jsonrpc: '2.0',
      id: 2,
      method: 'skill.list',
      params: {},
    })) as { result?: readonly Record<string, unknown>[] };
    expect(listed.result?.some((item) => item.name === 'humanizer')).toBe(true);
  });
});
