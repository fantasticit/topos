/**
 * **资料库要能列出这个用户所有工作空间里的产物。**
 *
 * 现有的 `library.search` 是**单工作空间**的：它先取当前选中的那个，再问它的资料库。
 * 而用户问的是"我做过的那份东西在哪"——他多半已经忘了那是在哪个工作空间里做的，
 * 那正是需要检索的原因。
 *
 * 每条结果必须带上出处（`workspaceId`），否则总览里两个同名文件没有任何办法分辨。
 *
 * 跨工作空间是**显式的一档**而不是换掉原来的行为：在某个工作空间里干活时，
 * 看到别的空间的产物是干扰；两种需求都真实，所以由调用方说明要哪种。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { ToposHost } from '@/host.js';
import { dispatchControl } from '@/control.js';
import type { searchAllLibraries } from '@topos/plugin-artifact';

async function searchAllArtifacts(
  host: ToposHost,
): Promise<Awaited<ReturnType<typeof searchAllLibraries>>> {
  const result = await dispatchControl(host, {
    jsonrpc: '2.0',
    id: 1,
    method: '@topos/plugin-artifact.search-all',
    params: {},
  });
  if ('error' in result) {
    throw new Error(JSON.stringify(result.error));
  }
  return result.result as Awaited<ReturnType<typeof searchAllLibraries>>;
}

import { artifactLibraryFor } from '@topos/plugin-artifact';

import { publishDelivered } from './support.js';

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function openHost() {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-lib-across-'));
  dirs.push(home);
  return new ToposHost({ home, homedir: home, env: {} });
}

/**
 * 在某个工作空间里发布一件产物。
 *
 * **进库与落盘两步都做**（`publishDelivered`）：那是产线的形态，而列举会滤掉交付
 * 目录里已经没有的那些——只进库的话这一整份用例拿到的是空表，而它们测的是别的东西。
 */
async function publishInto(host: ToposHost, workspaceId: string, name: string): Promise<void> {
  await host.createWorkspace(workspaceId, workspaceId);
  await publishDelivered(host, workspaceId, name);
}

describe('跨工作空间的资料库', () => {
  it('列得出所有工作空间里的产物', async () => {
    const host = await openHost();
    try {
      await publishInto(host, 'w1', '甲.md');
      await publishInto(host, 'w2', '乙.md');

      const found = await searchAllArtifacts(host);

      expect(found.map((one) => one.name).sort()).toEqual(['乙.md', '甲.md']);
    } finally {
      host.dispose();
    }
  });

  it('每条带上出处——总览里两个同名文件得分得清', async () => {
    const host = await openHost();
    try {
      await publishInto(host, 'w1', '同名.md');
      await publishInto(host, 'w2', '同名.md');

      const found = await searchAllArtifacts(host);

      expect(found.map((one) => one.workspaceId).sort()).toEqual(['w1', 'w2']);
    } finally {
      host.dispose();
    }
  });

  it('单工作空间那一档**没被改掉**——在里面干活时看别的空间是干扰', async () => {
    const host = await openHost();
    try {
      await publishInto(host, 'w1', '甲.md');
      await publishInto(host, 'w2', '乙.md');
      host.selectWorkspace('w1');
      const workspace = await host.workspaceOf('w1');

      const only = await artifactLibraryFor(workspace).search();

      expect(only.map((one) => one.artifact.name)).toEqual(['甲.md']);
    } finally {
      host.dispose();
    }
  });

  it('一个工作空间都没有时是空表，不抛', async () => {
    const host = await openHost();
    try {
      expect(await searchAllArtifacts(host)).toEqual([]);
    } finally {
      host.dispose();
    }
  });
});

/**
 * **两档检索返回同一种形状。**
 *
 * 形状不同的话，客户端要为"当前空间"和"所有空间"各写一套解析——而它们展示的
 * 是同一种东西。多出来的那一套迟早只更新一半：某天给产物加个字段，总览里就少一列，
 * 且没有任何地方会报错。
 *
 * 跨空间那一档**多一个 `workspaceId`**，那是它唯一该多的东西。
 */
describe('两档检索的形状', () => {
  it('字段一致，跨空间那档只多一个出处', async () => {
    const host = await openHost();
    try {
      await publishInto(host, 'w1', '甲.md');
      host.selectWorkspace('w1');
      const workspace = await host.workspaceOf('w1');

      const { searchLibrary } = await import('@topos/plugin-artifact');
      // 两档都得拿到工作区根，否则"多的那一个字段"会变成两个，测的就不是形状了。
      const one = (await searchLibrary(artifactLibraryFor(workspace), workspace.scope.root))[0];
      const all = (await searchAllArtifacts(host))[0];

      expect(one).toBeDefined();
      expect(all).toBeDefined();
      expect(Object.keys(all as object).sort()).toEqual(
        [...Object.keys(one as object), 'workspaceId'].sort(),
      );
    } finally {
      host.dispose();
    }
  });
});
