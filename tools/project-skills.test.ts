import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { afterEach, describe, expect, test } from 'vitest';

import { parseSkillDocument, syncProjectSkills, type ProjectSkill } from './project-skills.mjs';

const repositoryRoot = resolve(import.meta.dirname, '..');
const scriptPath = resolve(import.meta.dirname, 'project-skills.mjs');
const temporaryRoots: string[] = [];

function temporaryRepository(): string {
  const root = mkdtempSync(join(tmpdir(), 'topos-project-skills-'));
  temporaryRoots.push(root);
  return root;
}

function createSkill(root: string, name = 'demo-skill', optionalFields = ''): ProjectSkill {
  const description = '遇到演示问题时使用；覆盖构建与集成失败。';
  const skillRoot = resolve(root, '.agents/skills', name);
  mkdirSync(skillRoot, { recursive: true });
  writeFileSync(
    join(skillRoot, 'SKILL.md'),
    `---\nname: ${name}\ndescription: ${description}\n${optionalFields}---\n\n# 演示正文\n`,
  );
  return { name, description };
}

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) {
    rmSync(root, { force: true, recursive: true });
  }
});

describe('项目 skill 组织', () => {
  test('严格解析发现所需 frontmatter，并拒绝无效正文', () => {
    const valid = [
      '---',
      'name: demo',
      'description: 演示',
      'compatibility: Requires Node 22',
      'metadata:',
      '  author: topos',
      'allowed-tools: Bash(git:*) Read',
      '---',
      '',
      '正文',
      '',
    ].join('\n');
    expect(parseSkillDocument(valid, 'demo')).toMatchObject({
      name: 'demo',
      description: '演示',
      body: '正文',
    });
    expect(parseSkillDocument(valid, 'demo').frontmatter).toContain('metadata:\n  author: topos');
    expect(() =>
      parseSkillDocument('---\nname: demo\ndescription: [broken\n---\n正文', 'demo'),
    ).toThrow(/YAML frontmatter/);
    expect(() =>
      parseSkillDocument(`---\nname: ${'a'.repeat(65)}\ndescription: 演示\n---\n正文`, 'demo'),
    ).toThrow(/1-64/);
    expect(() =>
      parseSkillDocument(`---\nname: demo\ndescription: ${'a'.repeat(1025)}\n---\n正文`, 'demo'),
    ).toThrow(/1-1024/);
    expect(() =>
      parseSkillDocument("---\nname: demo\ndescription: '   '\n---\n正文", 'demo'),
    ).toThrow(/1-1024/);
    expect(
      parseSkillDocument(`---\nname: demo\ndescription: ${'😀'.repeat(600)}\n---\n正文`, 'demo')
        .description,
    ).toHaveLength(1200);
    expect(() =>
      parseSkillDocument(
        '---\nname: demo\ndescription: 演示\nmetadata:\n  version: 1\n---\n正文',
        'demo',
      ),
    ).toThrow(/字符串到字符串/);
    expect(() =>
      parseSkillDocument('--\nname: demo\ndescription: 演示\n---\n正文', 'demo'),
    ).toThrow(/frontmatter/);
    expect(() => parseSkillDocument('---\nname: demo\ndescription: 演示\n---\n', 'demo')).toThrow(
      /正文为空/,
    );
  });

  test('从唯一正文完整生成 Claude 入口，并兼容 CRLF、拒绝重复资源', () => {
    const root = temporaryRepository();
    const skill = createSkill(
      root,
      'demo-skill',
      'compatibility: Requires Node 22\nmetadata:\n  author: topos\nallowed-tools: Bash(git:*) Read\n',
    );

    expect(() => syncProjectSkills({ repoRoot: root, mode: 'check' })).toThrow(/未同步/);
    expect(syncProjectSkills({ repoRoot: root, mode: 'write' })).toEqual([skill.name]);
    expect(syncProjectSkills({ repoRoot: root, mode: 'check' })).toEqual([skill.name]);

    const entryPath = resolve(root, '.claude/skills', skill.name, 'SKILL.md');
    const entry = readFileSync(entryPath, 'utf8');
    expect(parseSkillDocument(entry, entryPath).description).toBe(skill.description);
    expect(entry).toContain(`../../../.agents/skills/${skill.name}/SKILL.md`);
    expect(entry).toContain('metadata:\n  author: topos');
    expect(entry).toContain('allowed-tools: Bash(git:*) Read');

    writeFileSync(entryPath, entry.replaceAll('\n', '\r\n'));
    expect(syncProjectSkills({ repoRoot: root, mode: 'check' })).toEqual([skill.name]);

    const duplicate = resolve(root, '.claude/skills', skill.name, 'duplicated-body.md');
    writeFileSync(duplicate, '重复正文');
    expect(() => syncProjectSkills({ repoRoot: root, mode: 'check' })).toThrow(/只能包含/);
    rmSync(duplicate);

    writeFileSync(entryPath, entry.replace('description:', 'description: 已漂移\nignored:'));
    expect(() => syncProjectSkills({ repoRoot: root, mode: 'check' })).toThrow(/未同步/);

    rmSync(entryPath, { force: true });
    const linkTarget = resolve(root, 'entry-link-target');
    const marker = resolve(linkTarget, '保留.txt');
    mkdirSync(linkTarget);
    writeFileSync(marker, '不得改写');
    symlinkSync(linkTarget, entryPath, process.platform === 'win32' ? 'junction' : 'dir');
    expect(() => syncProjectSkills({ repoRoot: root, mode: 'check' })).toThrow(/实体文件/);
    expect(() => syncProjectSkills({ repoRoot: root, mode: 'write' })).toThrow(/实体文件/);
    expect(readFileSync(marker, 'utf8')).toBe('不得改写');
  });

  test('仓库正文和 Claude 入口满足同一契约，Cursor 不保留重复入口或规则正文', () => {
    const skills = syncProjectSkills({ repoRoot: repositoryRoot, mode: 'check' });
    expect(skills.length).toBeGreaterThan(0);
    expect(existsSync(resolve(repositoryRoot, '.cursor/skills'))).toBe(false);

    for (const skill of skills) {
      expect(existsSync(resolve(repositoryRoot, `.cursor/rules/${skill}.mdc`))).toBe(false);
    }
  });

  test('Sumi 生成的技能由 Sumi 自己维护，项目技能同步不改写其入口', () => {
    const root = temporaryRepository();
    createSkill(root);
    const sumiSkill = createSkill(root, 'sumi-develop');
    const sumiEntry = resolve(root, '.claude/skills', sumiSkill.name, 'SKILL.md');
    mkdirSync(resolve(root, '.claude/skills', sumiSkill.name), { recursive: true });
    writeFileSync(sumiEntry, '由 Sumi 生成的入口\n');

    expect(syncProjectSkills({ repoRoot: root, mode: 'write' })).toEqual(['demo-skill']);
    expect(syncProjectSkills({ repoRoot: root, mode: 'check' })).toEqual(['demo-skill']);
    expect(readFileSync(sumiEntry, 'utf8')).toBe('由 Sumi 生成的入口\n');
  });

  test('删除与重命名正文时清理旧入口，但不删除夹带文件的目录', () => {
    const root = temporaryRepository();
    createSkill(root, 'first-skill');
    createSkill(root, 'second-skill');
    syncProjectSkills({ repoRoot: root, mode: 'write' });

    rmSync(resolve(root, '.agents/skills/first-skill'), { force: true, recursive: true });
    expect(() => syncProjectSkills({ repoRoot: root, mode: 'check' })).toThrow(/未同步/);
    expect(syncProjectSkills({ repoRoot: root, mode: 'write' })).toEqual(['second-skill']);
    expect(existsSync(resolve(root, '.claude/skills/first-skill'))).toBe(false);

    createSkill(root, 'renamed-skill');
    rmSync(resolve(root, '.agents/skills/second-skill'), { force: true, recursive: true });
    expect(syncProjectSkills({ repoRoot: root, mode: 'write' })).toEqual(['renamed-skill']);
    expect(existsSync(resolve(root, '.claude/skills/second-skill'))).toBe(false);
    expect(existsSync(resolve(root, '.claude/skills/renamed-skill/SKILL.md'))).toBe(true);

    writeFileSync(resolve(root, '.claude/skills/renamed-skill/保留.txt'), '不得删除');
    rmSync(resolve(root, '.agents/skills/renamed-skill'), { force: true, recursive: true });
    expect(() => syncProjectSkills({ repoRoot: root, mode: 'write' })).toThrow(/不是生成入口/);
  });

  test('CLI 真实执行检查入口，依赖安装不改写发现目录', () => {
    const result = spawnSync(
      process.execPath,
      [scriptPath, '--check', '--repo-root', repositoryRoot],
      {
        encoding: 'utf8',
      },
    );
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain('项目 skill 入口已同步');

    const packageJson = JSON.parse(
      readFileSync(resolve(repositoryRoot, 'package.json'), 'utf8'),
    ) as { scripts: Record<string, string> };
    expect(packageJson.scripts['skills:setup']).toBeUndefined();
    expect(packageJson.scripts.prepare).toBe('husky');
  });

  test('桌面发版说明与流水线先构建依赖产物', () => {
    const skill = readFileSync(
      resolve(repositoryRoot, '.agents/skills/desktop-packaging/SKILL.md'),
      'utf8',
    );
    const workflow = readFileSync(
      resolve(repositoryRoot, '.github/workflows/desktop-release.yml'),
      'utf8',
    );

    expect(skill).toContain('pnpm -r run build');
    expect(skill.indexOf('pnpm -r run build')).toBeLessThan(skill.indexOf('pnpm -r run typecheck'));
    expect(workflow).toContain('pnpm -r run build');
    expect(workflow.indexOf('pnpm -r run build')).toBeLessThan(
      workflow.indexOf('pnpm -r run typecheck'),
    );
  });
});
