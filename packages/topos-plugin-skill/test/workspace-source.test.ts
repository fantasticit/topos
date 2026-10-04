/**
 * **技能来源是工作区级的资产，不是进程级的。**
 *
 * 这一条从 core 的 `test/composition/agent-assembly.test.ts` 搬来（那边的
 * 「技能来源随工作区」整个 describe）：判据一字未改，只是落点从
 * `WorkspaceContext.skills` 换成了本包的 `workspaceSkillSource` / `skillSourceFor`
 * ——那个字段随技能外置一起删掉了。
 *
 * 守的是**隔离**：`w2` 的技能不许串到 `w1` 去。索引根是 `<ws>/skills`，一旦有人把
 * 这份来源挂到进程层（那是"少建两个对象"最自然的写法），第一个多工作区宿主就会
 * 把别人的技能列给模型看——而清单里多一行不会有任何东西报错。
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { openWorkspaceContext } from '@core/composition/index';

import { SKILL_CONFIG_KEY, skillSourceFor, workspaceSkillSource } from '@/runtime';
import { USER_SKILLS_DIRNAME } from '@/source';

import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

async function plant(root: string, name: string, body: string): Promise<void> {
  await mkdir(path.join(root, name), { recursive: true });
  await writeFile(path.join(root, name, 'SKILL.md'), body, 'utf8');
}

describe('技能来源随工作区', () => {
  it('一个工作区里装的技能不出现在另一个工作区的清单里', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const other = await openWorkspaceContext(fixture.runtime, {
      userId: 'u1',
      workspaceId: 'w2',
    });
    try {
      await plant(
        path.join(other.scope.dir, USER_SKILLS_DIRNAME),
        'demo',
        '---\nname: demo\ndescription: 只在 w2。\n---\n',
      );

      expect(await workspaceSkillSource(other).list()).toContain('demo');
      /*
       * 断的是**隔离**，不是"另一边恰好是空的"——包自带的那批在两边都看得见，
       * 因此这里只能断"没有 demo"。写成 `toEqual([])` 借的是一个已经不成立的巧合。
       */
      expect(await workspaceSkillSource(fixture.workspace).list()).not.toContain('demo');
    } finally {
      other.dispose();
    }
  });

  it('宿主显式给一份来源时就用它，且那仍然是按次运行的决定', async () => {
    fixture = await makeAgentFixture({ attempts: [] });

    const mine = skillSourceFor(fixture.workspace, {
      extensions: {
        [SKILL_CONFIG_KEY]: { skills: { list: async () => ['注入的'], load: async () => null } },
      },
    });
    const standard = skillSourceFor(fixture.workspace, { extensions: { [SKILL_CONFIG_KEY]: {} } });

    // 注入了还硬塞内置，等于调用方说了不算——那条口子会让每个用例都得先减去内置的。
    expect(await mine?.list()).toEqual(['注入的']);
    expect([...((await standard?.list()) ?? [])].sort()).toEqual([
      'create-desktop-pet',
      'create-topos-plugin',
      'humanizer',
      'minimax-docx',
      'minimax-pdf',
      'minimax-xlsx',
      'multi-search-engine',
      'web-access',
      'web-scraper',
    ]);
  });

  it('进程层没有技能这件事——挂上去就是跨工作区串台', async () => {
    fixture = await makeAgentFixture({ attempts: [] });

    expect(Object.keys(fixture.runtime)).not.toContain('skills');
  });
});
