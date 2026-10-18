/**
 * **一份技能不只有 `SKILL.md`。**
 *
 * 实测撞到的形态：用户装好一份带 `references/` 的技能，模型读得到正文，
 * 一去读正文里点名的子文件就被顶回来——
 *
 * ```
 * {"code":"path-outside-workspace","ok":false,
 *  "output":"路径 …/skills/demo/references/guide.md 解析后落在工作区根之外，已拒绝。"}
 * ```
 *
 * 根因不在安装，在**两条读取路径不是同一条**：`SKILL.md` 走 `SkillSource` 端口
 * （直接落到技能目录，不过工作区边界），子文件走 `Read` → `guardWorkspacePath`
 * （拿 `policy.workspaceRoot` 判，而那是 `<ws>/files`）。技能目录**本来就**在可写
 * 边界之外，且三层来源里有两层（`<home>/users/<uid>/skills`、包自带 `assets/skills`）连工作区
 * 都不在——把 `<ws>/skills` 加进白名单只能治其中一层。
 *
 * 所以判据落在：**子文件必须走与正文同一条路**，而那条路只读、且只到这一份技能的
 * 目录为止。
 */
import fs from 'node:fs';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createNodeSkillSource } from '@/source';
import type { SkillSource } from '@/ports';
import { createSkillTool } from '@/tool';

import { makeToolContext, type ToolContextFixture } from '@topos/core/testing';

let fixture: ToolContextFixture;
/** 技能目录**刻意放在沙箱根之外**——那正是真实布局（`<ws>/skills` 与 `<home>/users/<uid>/skills`）。 */
let skillsDir: string;

function writeSkillFile(relative: string, contents: string): string {
  const target = path.join(skillsDir, relative);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, contents, 'utf8');
  return target;
}

function tool(source?: SkillSource) {
  return createSkillTool({ skills: source ?? createNodeSkillSource({ dir: skillsDir }) });
}

beforeEach(() => {
  fixture = makeToolContext('skill-subfile');
  skillsDir = path.join(fixture.base, 'skills');
  writeSkillFile('demo/SKILL.md', '# demo\n细则见 references/guide.md。\n');
  writeSkillFile('demo/references/guide.md', '细则正文\n');
});

afterEach(() => {
  fixture.cleanup();
});

describe('技能子文件', () => {
  it('按相对路径读得出技能目录里的子文件', async () => {
    const result = await tool().execute({ name: 'demo', file: 'references/guide.md' }, fixture.ctx);

    expect(result.ok).toBe(true);
    expect(result.output).toBe('细则正文\n');
  });

  it('不给 file 时行为一字不变：仍然是正文', async () => {
    const result = await tool().execute({ name: 'demo' }, fixture.ctx);

    expect(result.ok).toBe(true);
    expect(result.output).toContain('细则见 references/guide.md。');
  });

  it('`..` 逃不出这份技能的目录', async () => {
    writeSkillFile('other/SKILL.md', '# 另一份\n');
    writeSkillFile('other/secret.md', '不该被 demo 读到\n');

    const result = await tool().execute({ name: 'demo', file: '../other/secret.md' }, fixture.ctx);

    expect(result.ok).toBe(false);
    expect(result.output).not.toContain('不该被 demo 读到');
  });

  it('绝对路径不是"相对技能目录"，一律拒掉', async () => {
    const outside = path.join(fixture.base, 'outside.md');
    fs.writeFileSync(outside, '工作区外的东西\n', 'utf8');

    const result = await tool().execute({ name: 'demo', file: outside }, fixture.ctx);

    expect(result.ok).toBe(false);
    expect(result.output).not.toContain('工作区外的东西');
  });

  it('指向目录之外的软链同样拒掉——判定要按文件系统语义，不是词法', async () => {
    const outside = path.join(fixture.base, 'outside.md');
    fs.writeFileSync(outside, '软链目标\n', 'utf8');
    fs.symlinkSync(outside, path.join(skillsDir, 'demo', 'link.md'));

    const result = await tool().execute({ name: 'demo', file: 'link.md' }, fixture.ctx);

    expect(result.ok).toBe(false);
    expect(result.output).not.toContain('软链目标');
  });

  it('没有这个子文件时**列出这份技能里有哪些文件**，模型才改得对', async () => {
    const result = await tool().execute({ name: 'demo', file: 'references/nope.md' }, fixture.ctx);

    expect(result.ok).toBe(false);
    expect(result.code).toBe('read-failed');
    expect(result.output).toContain('references/guide.md');
  });

  it('技能名不存在时仍是通用资源不存在，不因为多给了 file 就换一种失败', async () => {
    const result = await tool().execute({ name: 'nope', file: 'a.md' }, fixture.ctx);

    expect(result.ok).toBe(false);
    expect(result.code).toBe('resource-not-found');
  });

  it('给不出目录的来源（内存技能）明确说读不了，而不是假装读到了空文件', async () => {
    const memory: SkillSource = {
      list: () => Promise.resolve(['inline']),
      load: (name: string) => Promise.resolve(name === 'inline' ? '# 内存里那份\n' : null),
    };

    const result = await tool(memory).execute({ name: 'inline', file: 'a.md' }, fixture.ctx);

    expect(result.ok).toBe(false);
    expect(result.code).toBe('read-failed');
  });
});
