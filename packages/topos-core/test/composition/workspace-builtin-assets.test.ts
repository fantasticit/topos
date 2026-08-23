/**
 * **接线**：内置资产要真的出现在工作区的来源上。
 *
 * `assets.ts` 自己全绿，不代表任何一个宿主看得见它们——那会是一个"有实现、有用例、
 * 零调用者"的模块，本仓库出过这种事。工作区是两个宿主唯一共用的那一层，接在这里，
 * 命令行与桌面端同时生效。**core 这一侧现在只剩专家**，其余三类资产各自跟着自己的
 * 插件包走了。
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
  /*
   * **技能那三条搬走了**：`WorkspaceContext.skills` 随技能外置一起删掉了（core 不该
   * 为一个插件的资产去认识它的类型），三层叠加的来源改由 `@topos/plugin-skill` 的
   * `workspaceSkillSource(workspace)` 给。判据（清单不空、工作区盖过内置、显式注入
   * 不被污染）逐条搬进那个包的 `workspace-source.test.ts`，一个字没改。
   *
   * **团队那一半更早搬走**，判据在 `@topos/plugin-team` 的 `builtin-teams.test.ts`。
   */
  it('专家开箱就有', async () => {
    const { workspace, process } = await openFresh();
    try {
      expect(await workspace.experts.list()).toContain('researcher');
    } finally {
      workspace.dispose();
      process.dispose();
    }
  });

  it('工作区里同名的专家盖过内置——用户改了就该以他改的为准', async () => {
    const { workspace, process } = await openFresh();
    try {
      const dir = workspace.scope.paths.experts;
      await mkdir(dir, { recursive: true });
      await writeFile(
        path.join(dir, 'researcher.json'),
        JSON.stringify({ description: '我自己写的那一份', tools: ['Read'], mode: 'read-only' }),
        'utf8',
      );

      expect(await workspace.experts.load('researcher')).toContain('我自己写的那一份');
      // 盖掉之后清单里仍只有一个 researcher：并集要去重。
      const listed = (await workspace.experts.list()).filter((one) => one === 'researcher');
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
      experts: { load: async () => null, list: async () => ['只有我'] },
    });
    try {
      // 注入了还硬塞内置，等于调用方说了不算——那条口子会让每个用例都得先减去内置的。
      expect(await workspace.experts.list()).toEqual(['只有我']);
    } finally {
      workspace.dispose();
      process.dispose();
    }
  });
});
