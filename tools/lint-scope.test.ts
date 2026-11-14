import { describe, expect, test } from 'vitest';
import { isGeneratedSkillEntry, isSkillAsset, isSumiGeneratedAsset } from './lint-scope.mjs';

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

describe('照抄进来的项目级技能树同样不进 lint', () => {
  test('vendored 技能的脚本与正文都被排除', () => {
    expect(isSkillAsset('.agents/skills/impeccable/scripts/live-browser.js')).toBe(true);
    expect(isSkillAsset('.agents/skills/impeccable/reference/polish.md')).toBe(true);
    expect(isSkillAsset('/Users/x/topos/.agents/skills/impeccable/SKILL.md')).toBe(true);
    expect(isSkillAsset('.agents/skills/vercel-react-best-practices/rules/rerender-memo.md')).toBe(
      true,
    );
    expect(isSkillAsset('.agents/skills/vercel-react-best-practices/AGENTS.md')).toBe(true);
  });

  test('本仓自己写的项目级技能照常进 lint', () => {
    expect(isSkillAsset('.agents/skills/desktop-packaging/SKILL.md')).toBe(false);
    expect(isSkillAsset('.agents/skills/systematic-debugging/SKILL.md')).toBe(false);
    expect(isSkillAsset('.agents/skills/BOOTSTRAP.md')).toBe(false);
  });

  test('生成出来的发现入口是本仓产物，照常进 lint', () => {
    expect(isSkillAsset('.claude/skills/impeccable/SKILL.md')).toBe(false);
    expect(isSkillAsset('.claude/skills/vercel-react-best-practices/SKILL.md')).toBe(false);
  });
});

describe('生成的技能发现入口不交给格式化器改写', () => {
  test('.claude/skills/<名>/SKILL.md 是生成器的独占产物', () => {
    expect(isGeneratedSkillEntry('.claude/skills/impeccable/SKILL.md')).toBe(true);
    expect(
      isGeneratedSkillEntry('/Users/x/topos/.claude/skills/vercel-react-best-practices/SKILL.md'),
    ).toBe(true);
  });

  test('入口目录外的文件与正文目录照常格式化', () => {
    expect(isGeneratedSkillEntry('.claude/skills/README.md')).toBe(false);
    expect(isGeneratedSkillEntry('.agents/skills/impeccable/SKILL.md')).toBe(false);
    expect(isGeneratedSkillEntry('.claude/settings.json')).toBe(false);
  });
});

describe('Sumi 产物由 Sumi 校验', () => {
  test('识别 Sumi 生成的入口，保留 Topos 自己维护的文件', () => {
    for (const file of [
      'control/bin/sumi.cjs',
      'control/bin/sumi-hook.cjs',
      'control/vendor/sumi-runtime.json',
      '.agents/skills/sumi-adopt/SKILL.md',
      '.agents/commands/sumi/check.md',
      '.claude/commands/sumi/check.md',
      '.claude/skills/sumi-adopt/SKILL.md',
      '.cursor/rules/sumi-check.mdc',
      '.cursor/commands/sumi-check.md',
    ]) {
      expect(isSumiGeneratedAsset(file)).toBe(true);
    }
    for (const file of [
      'control/config.yaml',
      '.agents/skills/desktop-packaging/SKILL.md',
      '.agents/commands/sumi/nested/check.md',
      '.claude/skills/sumi-adopt/notes.md',
      '.cursor/rules/project-check.mdc',
      '.cursor/rules/sumi-check.md',
    ]) {
      expect(isSumiGeneratedAsset(file)).toBe(false);
    }
  });
});
