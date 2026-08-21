/**
 * **一个用户的资料库要能列出他所有工作空间里的产物。**
 *
 * 资料库本身是工作区级的（索引根是 `<wsid>/library`），那是对的——产物属于产生它的
 * 那次工作。但用户问的是"我做过的东西在哪"，而不是"w1 里有什么"：他多半已经忘了
 * 那份东西是在哪个工作空间里做的，那正是需要检索的原因。
 *
 * ## 为什么是遍历而不是另建一份用户级索引
 *
 * 另建一份意味着**同一件事有两处记录**，而它们迟早不一致：一次发布写了工作区索引、
 * 用户级索引那一半没写成，产物就在总览里消失了，且工作区里明明还在。遍历慢一点，
 * 但"总览缺东西"这种故障不会存在。
 *
 * 每条结果必须带上它来自哪个工作空间——不带的话，用户在总览里看到两个同名文件，
 * 没有任何办法分辨。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { createProcessContext, openWorkspaceContext } from '@core/composition/index';

import { artifactLibraryFor } from '@/runtime';
import { searchUserArtifacts } from '@/user-library';

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function tempHome(): Promise<string> {
  const made = await mkdtemp(path.join(os.tmpdir(), 'topos-user-lib-'));
  dirs.push(made);
  return made;
}

/** 在某个工作空间里发布一件产物。 */
async function publishInto(
  runtime: ReturnType<typeof createProcessContext>,
  workspaceId: string,
  name: string,
): Promise<void> {
  const ws = await openWorkspaceContext(runtime, { userId: 'u1', workspaceId });
  try {
    await artifactLibraryFor(ws).publish({
      name,
      content: new TextEncoder().encode(`${name} 的内容`),
      mediaType: 'text/plain',
      origin: { sessionId: 's1', runId: 'r1', via: 'publish' },
    });
  } finally {
    ws.dispose();
  }
}

describe('用户级资料库', () => {
  it('列得出所有工作空间里的产物——用户多半忘了东西是在哪个空间里做的', async () => {
    const home = await tempHome();
    const runtime = createProcessContext({ home });
    try {
      await publishInto(runtime, 'w1', '甲.md');
      await publishInto(runtime, 'w2', '乙.md');

      const found = await searchUserArtifacts(runtime, 'u1');

      expect(found.map((one) => one.artifact.name).sort()).toEqual(['乙.md', '甲.md']);
    } finally {
      runtime.dispose();
    }
  });

  it('每条带上它来自哪个工作空间——不带的话两个同名文件没法分辨', async () => {
    const home = await tempHome();
    const runtime = createProcessContext({ home });
    try {
      await publishInto(runtime, 'w1', '同名.md');
      await publishInto(runtime, 'w2', '同名.md');

      const found = await searchUserArtifacts(runtime, 'u1');

      expect(found.map((one) => one.workspaceId).sort()).toEqual(['w1', 'w2']);
    } finally {
      runtime.dispose();
    }
  });

  it('一个工作空间都没有时是空表，不抛——新机器是正常状态', async () => {
    const home = await tempHome();
    const runtime = createProcessContext({ home });
    try {
      expect(await searchUserArtifacts(runtime, 'u1')).toEqual([]);
    } finally {
      runtime.dispose();
    }
  });

  it('检索条件照样生效——总览不该是一个只能全量看的死列表', async () => {
    const home = await tempHome();
    const runtime = createProcessContext({ home });
    try {
      await publishInto(runtime, 'w1', '报告.md');
      await publishInto(runtime, 'w2', '草稿.md');

      const found = await searchUserArtifacts(runtime, 'u1', { text: '报告' });

      expect(found.map((one) => one.artifact.name)).toEqual(['报告.md']);
    } finally {
      runtime.dispose();
    }
  });

  it('有工作空间但里面一件产物都没有时，不影响其余的——空不是错', async () => {
    const home = await tempHome();
    const runtime = createProcessContext({ home });
    try {
      await publishInto(runtime, 'w1', '好的.md');
      // 一个建了但什么都没发布过的工作空间。
      const empty = await openWorkspaceContext(runtime, { userId: 'u1', workspaceId: '空的' });
      empty.dispose();

      const found = await searchUserArtifacts(runtime, 'u1');

      expect(found.map((one) => one.artifact.name)).toEqual(['好的.md']);
    } finally {
      runtime.dispose();
    }
  });
});
