import { describe, expect, it } from 'vitest';

import { listedExperts, listedSkills, matchingSkills, type LaunchpadAsset } from '@/app-state.js';

const assets: readonly LaunchpadAsset[] = [
  { kind: 'skill', id: 'alpha', workspaceId: 'w1', summary: 'slides' },
  { kind: 'skill', id: 'beta', workspaceId: 'w2' },
  { kind: 'expert', id: 'gamma', workspaceId: 'w1' },
];

describe('技能清单', () => {
  it('列出全部技能，不按工作区裁，也不含专家', () => {
    expect(listedSkills(assets).map((item) => item.id)).toEqual(['alpha', 'beta']);
  });

  it('列出全部专家，不含技能', () => {
    expect(listedExperts(assets).map((item) => item.id)).toEqual(['gamma']);
  });

  it('按标识或摘要过滤', () => {
    const skills = listedSkills(assets);
    expect(matchingSkills(skills, 'BET').map((item) => item.id)).toEqual(['beta']);
    expect(matchingSkills(skills, 'sli').map((item) => item.id)).toEqual(['alpha']);
    expect(matchingSkills(skills, '').map((item) => item.id)).toEqual(['alpha', 'beta']);
  });
});
