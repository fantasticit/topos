import { describe, expect, it } from 'vitest';

import { expertSkillDirsOf, migrateLegacyExpertSkills } from '@/expert-package';

describe('专家包技能声明', () => {
  it('只读取插件命名空间里的规范相对目录', () => {
    expect(
      expertSkillDirsOf({
        source: '/catalog/expert.json',
        extensions: {
          '@topos/plugin-skill': {
            directories: ['skills/research', 'skills/writing'],
          },
        },
      }),
    ).toEqual(['skills/research', 'skills/writing']);
  });

  it('不把仅有保留名前缀或零号后缀的普通目录误判为设备名', () => {
    expect(
      expertSkillDirsOf({
        source: '/catalog/expert.json',
        extensions: {
          '@topos/plugin-skill': {
            directories: ['skills/console', 'skills/COM0', 'skills/LPT0.md'],
          },
        },
      }),
    ).toEqual(['skills/console', 'skills/COM0', 'skills/LPT0.md']);
  });

  it.each([
    '/absolute',
    'C:/absolute',
    String.raw`C:\absolute`,
    './relative',
    'skills//nested',
    'skills/',
    '.',
    'skills/bad<name',
    'skills/bad>name',
    'skills/bad:name',
    'skills/bad"name',
    'skills/bad|name',
    'skills/bad?name',
    'skills/bad*name',
    'skills/trailing.',
    'skills/trailing ',
    'skills/CON',
    'skills/prn.md',
    'skills/AuX',
    'skills/nul.txt',
    'skills/COM1',
    'skills/com9.log',
    'skills/LPT1',
    'skills/lpt9.md',
  ])('拒绝非规范路径 %s', (directory) => {
    expect(() =>
      expertSkillDirsOf({
        source: '/catalog/expert.json',
        extensions: { '@topos/plugin-skill': { directories: [directory] } },
      }),
    ).toThrow(/绝对路径、空段、\. 或 \.\./u);
  });

  it('命名空间存在但不是对象时拒绝，而不是伪装成未声明', () => {
    expect(() =>
      expertSkillDirsOf({
        source: '/catalog/expert.json',
        extensions: { '@topos/plugin-skill': 'broken' },
      }),
    ).toThrow(/命名空间必须是对象/u);
  });

  it('拒绝越出专家包根目录的声明', () => {
    expect(() =>
      expertSkillDirsOf({
        source: '/catalog/expert.json',
        extensions: {
          '@topos/plugin-skill': { directories: ['../outside'] },
        },
      }),
    ).toThrow(/\.\. 段/u);
  });

  it('拒绝同名目录以免按声明顺序静默覆盖', () => {
    expect(() =>
      expertSkillDirsOf({
        source: '/catalog/expert.json',
        extensions: {
          '@topos/plugin-skill': {
            directories: ['one/research', 'two/research'],
          },
        },
      }),
    ).toThrow(/同名/u);
  });

  it('没有插件声明时不贡献任何目录', () => {
    expect(expertSkillDirsOf({ source: '/catalog/expert.json', extensions: {} })).toEqual([]);
  });
});

describe('旧专家包技能声明迁移', () => {
  it('把顶层 skills 移入插件命名空间并规范化历史路径', () => {
    const migrated = JSON.parse(
      migrateLegacyExpertSkills(
        '/catalog/expert.json',
        JSON.stringify({ name: 'legacy', extensions: { other: true }, skills: ['./skills/a/'] }),
      ),
    ) as Record<string, unknown>;

    expect(migrated).not.toHaveProperty('skills');
    expect(migrated).toMatchObject({
      extensions: {
        other: true,
        '@topos/plugin-skill': { directories: ['skills/a'] },
      },
    });
  });

  it('同时存在新旧声明时拒绝静默覆盖', () => {
    expect(() =>
      migrateLegacyExpertSkills(
        '/catalog/expert.json',
        JSON.stringify({
          skills: ['skills/a'],
          extensions: { '@topos/plugin-skill': { directories: ['skills/b'] } },
        }),
      ),
    ).toThrow(/同时声明/u);
  });

  it.each(['C:/absolute', 'skills/bad:name', 'skills/trailing.', 'skills/CON.txt'])(
    '旧字段迁移同样拒绝跨平台非法目录 %s',
    (directory) => {
      expect(() =>
        migrateLegacyExpertSkills(
          '/catalog/expert.json',
          JSON.stringify({ name: 'legacy', skills: [directory] }),
        ),
      ).toThrow(/相对路径/u);
    },
  );
});
