import { describe, expect, test } from 'vitest';
import { isSkillAsset } from './lint-scope.mjs';

describe('内置技能资产不进 lint', () => {
  test('技能目录下的脚本被排除——它是随正文发出去的资产，不是本仓源码', () => {
    expect(
      isSkillAsset('packages/topos-core/assets/skills/fireworks-tech-graph/scripts/svg2png.js'),
    ).toBe(true);
    expect(isSkillAsset('packages/topos-core/assets/skills/tmux/SKILL.md')).toBe(true);
  });

  test('绝对路径同样认得出——lint-staged 传进来的就是绝对路径', () => {
    expect(
      isSkillAsset('/Users/x/topos/packages/topos-core/assets/skills/recon/scripts/run.mjs'),
    ).toBe(true);
  });

  test('包里的源码与测试照常进 lint', () => {
    expect(isSkillAsset('packages/topos-core/src/node/skill-source.ts')).toBe(false);
    expect(isSkillAsset('packages/topos-core/test/tools/skill-dir.test.ts')).toBe(false);
  });

  test('技能之外的资产不受影响——专家与团队是本仓自己写的 JSON', () => {
    expect(isSkillAsset('packages/topos-core/assets/experts/debugger.json')).toBe(false);
    expect(isSkillAsset('packages/topos-core/assets/teams/bug-hunt/TEAM.md')).toBe(false);
  });

  test('名字里带 skills 的普通目录不算——判据是包的 assets/skills/ 那一段', () => {
    expect(isSkillAsset('packages/topos-app/src/skills/SkillPicker.tsx')).toBe(false);
    expect(isSkillAsset('docs/assets/skills/note.md')).toBe(false);
  });
});
