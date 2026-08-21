/**
 * **包自带的团队**：随包发布、随包升级，且开箱就用得上。
 *
 * 这两条此前住在 core 的 `test/composition/builtin-assets.test.ts` 与
 * `workspace-builtin-assets.test.ts`。`assets/teams/` 随 `createBuiltinTeams()`
 * 一起搬过来——资产要与**唯一的加载器**同包，否则"内置的从哪来"就有两个答案。
 * 判据一个字没改。
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { createBuiltinExperts } from '@core/composition';

import { parseTeamConfig } from '@/parse';
import { BUILTIN_TEAMS_DIR, createBuiltinTeams } from '@/node/index';

describe('包自带的团队', () => {
  it('清单不是空的——一个空清单等于没预制', async () => {
    expect((await createBuiltinTeams().list()).length).toBeGreaterThan(0);
  });

  it('每个团队都解析得过，且点到的专家都在内置里', async () => {
    const teams = createBuiltinTeams();
    const known = new Set(await createBuiltinExperts().list());

    for (const name of await teams.list()) {
      const text = await teams.load(name);
      expect(text).not.toBeNull();
      const config = parseTeamConfig(text as string, name);
      // 点了一个不存在的专家，召集时才炸——那时用户已经在等结果了。
      const missing = [config.leader, ...config.members.map((one) => one.expert)].filter(
        (expert) => !known.has(expert),
      );
      expect({ name, missing }).toEqual({ name, missing: [] });
    }
  });

  /**
   * **进不进发布物是一条独立的判据。**
   *
   * 上面那两条跑在源码树上，`assets/` 就在那儿，它们永远绿。而 npm 只发 `files`
   * 列出来的东西——漏了这一项，装了包的人拿到的是一个**空清单**，且不报错：
   * `list()` 返回 `[]` 是"这个工作区还没有团队"这个正常状态。
   */
  it('assets/ 在 package.json 的 files 里', async () => {
    const manifest = JSON.parse(
      await readFile(path.join(BUILTIN_TEAMS_DIR, '..', '..', 'package.json'), 'utf8'),
    ) as { files: string[] };

    expect(manifest.files).toContain('assets');
  });
});
