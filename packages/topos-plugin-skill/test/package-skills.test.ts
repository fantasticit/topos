import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createProcessContext } from '@topos/core';
import { describe, expect, it } from 'vitest';
import { expertSkillContributionsOf } from '@/package-skills';
import { skillsFollowingSummon } from '@/namespace';
import { runSkillControl } from '@/control';

describe('专家资产附带技能', () => {
  it('仅已声明目录进入命名空间，召唤前休眠、选中后加入同一来源', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'topos-skill-package-'));
    const process = createProcessContext({ home: root });
    const packages = [{ root, manifest: { id: 'fixture-expert', skillDirs: ['skills/local'] } }];
    try {
      await mkdir(path.join(root, 'skills/local'), { recursive: true });
      await writeFile(path.join(root, 'skills/local/SKILL.md'), '# 专家技能');
      const contributions = expertSkillContributionsOf(packages);
      const base = { list: async () => [], load: async () => null };
      expect(await skillsFollowingSummon(base, contributions, undefined).list()).toEqual([]);
      expect(
        await skillsFollowingSummon(base, contributions, 'fixture-expert').load(
          'fixture-expert/local',
        ),
      ).toBe('# 专家技能');
      expect(
        await runSkillControl(
          { process, adapters: { host: { assets: async () => ({ packages }) } } },
          'dormant',
          {},
        ),
      ).toEqual({ count: 1, names: ['fixture-expert/local'] });
    } finally {
      process.dispose();
      await rm(root, { recursive: true, force: true });
    }
  });
});
