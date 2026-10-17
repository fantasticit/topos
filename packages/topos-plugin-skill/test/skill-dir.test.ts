/**
 * **带脚本的技能要跑得起来**。
 *
 * Agent Skills 的通行形态是「一份 SKILL.md + 一个 scripts 目录」，正文里的命令写作
 * `"$SKILL_ROOT/scripts/x.sh"`。可 `Skill` 工具此前只回正文——模型拿到一句
 * `$SKILL_ROOT/...` 却无从知道 `SKILL_ROOT` 是什么，而技能目录既可能在用户家目录下，
 * 也可能在 `@topos/core` 的内置资产里（`assets.ts` 的 overlay）。
 *
 * 于是这类技能装了等于没装：模型要么瞎猜一个路径，要么放弃用脚本自己重写一遍。
 * 判据因此落在**工具的输出**上：正文之后必须能读出这份技能的绝对目录。
 */
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { overlaySkillSource } from '@/overlay';
import { createNodeSkillSource } from '@/source';
import type { SkillSource } from '@/ports';
import { createSkillTool } from '@/tool';

import { makeToolContext, type ToolContextFixture } from '@topos/core/testing';

let fixture: ToolContextFixture;
const dirs: string[] = [];

async function skillDir(name: string, body: string): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'topos-skill-dir-'));
  dirs.push(root);
  await mkdir(path.join(root, name), { recursive: true });
  await writeFile(path.join(root, name, 'SKILL.md'), body, 'utf8');
  return root;
}

beforeEach(() => {
  fixture = makeToolContext('skill-dir');
});

afterEach(async () => {
  fixture.cleanup();
  await Promise.all(dirs.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

describe('技能目录', () => {
  it('Node 来源给得出一份技能的绝对目录', async () => {
    const root = await skillDir('charts', '# 画图\n');
    const source = createNodeSkillSource({ dir: root });

    expect(await source.dirOf?.('charts')).toBe(path.join(root, 'charts'));
  });

  it('没有这个技能、或名字不安全时给不出目录——那是"没有"，不是错误', async () => {
    const root = await skillDir('charts', '# 画图\n');
    const source = createNodeSkillSource({ dir: root });

    expect(await source.dirOf?.('nope')).toBeNull();
    expect(await source.dirOf?.('../etc')).toBeNull();
  });

  it('叠加来源里，目录跟着**正文的胜者**走', async () => {
    const userRoot = await skillDir('charts', '# 用户自己那份\n');
    const builtinRoot = await skillDir('charts', '# 内置那份\n');
    const builtinOnly = await skillDir('recon', '# 只有内置有\n');
    const merged = overlaySkillSource(
      createNodeSkillSource({ dir: userRoot }),
      overlaySkillSource(
        createNodeSkillSource({ dir: builtinRoot }),
        createNodeSkillSource({ dir: builtinOnly }),
      ),
    );

    expect(await merged.dirOf?.('charts')).toBe(path.join(userRoot, 'charts'));
    expect(await merged.dirOf?.('recon')).toBe(path.join(builtinOnly, 'recon'));
  });

  it('上层有正文却给不出目录时**到此为止**——不许把它的正文配上下层的脚本目录', async () => {
    /*
     * 这是 `overlaySkillSource.dirOf` 里唯一一条不能靠"跟着胜者走"一句话概括的分支，也是
     * 三条里最容易悄悄做错事的那条：内存来源（用户在界面上直接写的技能、测试夹具）
     * 有正文、没有目录。此时若继续往下问，模型拿到的是**上层的正文 + 下层的目录**——
     * 正文说 `"$SKILL_ROOT/scripts/render.sh --width 800"`，跑起来的却是同名技能的
     * 另一份脚本，参数根本不保证一样。它不报「找不到」，它安静地做错事。
     *
     * 两个来源都叫 `charts` 才测得到这条：名字不同的话，上层根本没有正文，
     * 走的是另一条分支。
     */
    const builtinRoot = await skillDir('charts', '# 内置那份\n');
    const inMemory: SkillSource = {
      list: () => Promise.resolve(['charts']),
      load: (name: string) => Promise.resolve(name === 'charts' ? '# 内存里那份\n' : null),
    };
    const merged = overlaySkillSource(inMemory, createNodeSkillSource({ dir: builtinRoot }));

    expect(await merged.load('charts')).toBe('# 内存里那份\n');
    expect(await merged.dirOf?.('charts')).toBeNull();
  });

  it('上层连正文都没有时才轮到下层的目录——否则这一层就成了摆设', async () => {
    const builtinRoot = await skillDir('recon', '# 只有内置有\n');
    const inMemory: SkillSource = {
      list: () => Promise.resolve([]),
      load: () => Promise.resolve(null),
    };
    const merged = overlaySkillSource(inMemory, createNodeSkillSource({ dir: builtinRoot }));

    expect(await merged.dirOf?.('recon')).toBe(path.join(builtinRoot, 'recon'));
  });

  it('工具在正文之后报出技能目录，模型据此解析 $SKILL_ROOT', async () => {
    const root = await skillDir('charts', '# 画图\n跑 "$SKILL_ROOT/scripts/render.sh"。\n');
    const tool = createSkillTool({ skills: createNodeSkillSource({ dir: root }) });

    const result = await tool.execute({ name: 'charts' }, fixture.ctx);

    expect(result.ok).toBe(true);
    expect(result.output).toContain('$SKILL_ROOT/scripts/render.sh');
    expect(result.output).toContain(path.join(root, 'charts'));
  });

  it('给不出目录的来源，输出与正文**逐字节相同**——不许凭空多一行', async () => {
    const body = '# 评审\n逐条对照验收标准。\n';
    const memory: SkillSource = {
      list: () => Promise.resolve(['review']),
      load: (name: string) => Promise.resolve(name === 'review' ? body : null),
    };
    const tool = createSkillTool({ skills: memory });

    const result = await tool.execute({ name: 'review' }, fixture.ctx);

    expect(result.output).toBe(body);
  });
});
