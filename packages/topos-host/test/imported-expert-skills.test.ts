import { readdirSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { builtinExpertPackages } from '@topos/experts';
import { skillsFollowingSummon, type SkillSource } from '@topos/plugin-skill';

import { EXPERT_PACKAGE_DEFAULTS } from '@/expert-package-defaults.js';
import { expertSkillContributionsOf } from '@/expert-package-skills.js';

const IMPORTED = [
  'ai-content-creator-team',
  'engineering-assurance-team',
  'engineering-workflow-skills',
  'job-hunt',
  'marketing-campaign-team',
  'mermaid-diagram-expert',
  'opc-team',
  'stock-partner-team',
];
const EMPTY: SkillSource = { list: async () => [], load: async () => null };

describe('新增专家的技能接线', () => {
  it('八个包的盘上技能全部在召唤后可读取，离开召唤作用域后不可读取', async () => {
    const found = await builtinExpertPackages(EXPERT_PACKAGE_DEFAULTS);
    const contributions = expertSkillContributionsOf(found.packages);
    const hidden = skillsFollowingSummon(EMPTY, contributions, null);
    let checked = 0;
    for (const id of IMPORTED) {
      const pkg = found.packages.find((one) => one.manifest.id === id);
      expect(pkg).toBeDefined();
      const skills = skillsFollowingSummon(EMPTY, contributions, id);
      const root = path.join(pkg?.root as string, 'skills');
      const expected = readdirSync(root, { withFileTypes: true })
        .filter((one) => one.isDirectory())
        .map((one) => `${id}/${one.name}`)
        .sort();
      expect([...(await skills.list())].sort()).toEqual(expected);
      for (const name of expected) {
        expect((await skills.load(name))?.length ?? 0).toBeGreaterThan(0);
        expect(await skills.dirOf?.(name)).toBe(path.join(root, name.split('/')[1] as string));
        expect(await hidden.load(name)).toBeNull();
        checked += 1;
      }
    }
    expect(checked).toBe(21);
  });
});
