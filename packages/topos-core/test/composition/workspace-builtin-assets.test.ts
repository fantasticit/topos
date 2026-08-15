/**
 * **接线**：内置资产要真的出现在工作区的来源上。
 *
 * `assets.ts` 自己全绿，不代表任何一个宿主看得见它们——那会是一个"有实现、有用例、
 * 零调用者"的模块，本仓库出过这种事。工作区是两个宿主唯一共用的那一层，接在这里，
 * 命令行与桌面端同时生效。
 *
 * 判据落在 `WorkspaceContext` 的来源上，而不是某个宿主的私有装配：后者只能证明
 * 那一个宿主接上了。
 */
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { createProcessContext, openWorkspaceContext } from '@/composition';

const homes: string[] = [];

afterEach(async () => {
  await Promise.all(homes.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function openFresh() {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-assets-'));
  homes.push(home);
  const process = createProcessContext({ home });
  const workspace = await openWorkspaceContext(process, {
    userId: 'u1',
    workspaceId: 'w1',
    createIfMissing: true,
  });
  return { home, process, workspace };
}

describe('一个全新的工作区', () => {
  it('技能清单不是空的——空清单等于三套机制形同虚设', async () => {
    const { workspace, process } = await openFresh();
    try {
      const skills = await workspace.skills.list();

      expect(skills).toContain('research');
      expect(await workspace.skills.load('research')).toContain('调研');
    } finally {
      workspace.dispose();
      process.dispose();
    }
  });

  it('专家与团队同样开箱就有', async () => {
    const { workspace, process } = await openFresh();
    try {
      const [experts, teams] = await Promise.all([
        workspace.experts.list(),
        workspace.teams.list(),
      ]);

      expect(experts).toContain('researcher');
      expect(teams).toContain('research-brief');
    } finally {
      workspace.dispose();
      process.dispose();
    }
  });

  it('工作区里同名的盖过内置——用户改了就该以他改的为准', async () => {
    const { workspace, process } = await openFresh();
    try {
      const dir = path.join(workspace.scope.paths.skills, 'research');
      await mkdir(dir, { recursive: true });
      await writeFile(path.join(dir, 'SKILL.md'), '我自己写的那一份', 'utf8');

      expect(await workspace.skills.load('research')).toBe('我自己写的那一份');
      // 盖掉之后清单里仍只有一个 research：并集要去重。
      const listed = (await workspace.skills.list()).filter((one) => one === 'research');
      expect(listed).toHaveLength(1);
    } finally {
      workspace.dispose();
      process.dispose();
    }
  });

  it('显式注入的来源不被内置污染——测试与插件要能拿到一个干净的世界', async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'topos-assets-'));
    homes.push(home);
    const process = createProcessContext({ home });
    const workspace = await openWorkspaceContext(process, {
      userId: 'u1',
      workspaceId: 'w1',
      createIfMissing: true,
      skills: { load: async () => null, list: async () => ['只有我'] },
    });
    try {
      // 注入了还硬塞内置，等于调用方说了不算——那条口子会让每个用例都得先减去内置的。
      expect(await workspace.skills.list()).toEqual(['只有我']);
    } finally {
      workspace.dispose();
      process.dispose();
    }
  });
});
