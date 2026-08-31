/**
 * 技能探测：**真去列一遍**工作区的技能目录。
 *
 * 两条判据带着分量：
 *
 *  1. **不创建。** 自检不该有副作用；工作区不存在本身就是一条要报的事实。
 *  2. **列的是解析后的那一个工作区。** 看错工作区的话，报出来的是另一处的技能
 *     ——一份看着正常、内容却答非所问的报告。
 */
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { createProcessContext, openWorkspaceContext } from '@topos/core';
import type { ProcessContext } from '@topos/core';
import { afterEach, describe, expect, it } from 'vitest';

import { collectSkillDiagnostic, probeSkills, type SkillLister } from '@/diagnostics.js';

/**
 * 技能怎么列，**由调用方给**（生产里给的是 `@topos/plugin-skill` 的三层叠加来源）。
 *
 * 这里给一份只扫 `<ws>/skills` 的：本包不许依赖任何插件（依赖白名单只有 `@topos/core`），
 * 而这几条用例守的是**探测本身**——不创建、看对工作区、成功与失败说的不是同一句话。
 * 三层怎么叠是插件那边的事，判据在
 * `packages/topos-plugin-skill/test/user-assets.test.ts`。
 */
const listWorkspaceSkills: SkillLister = (workspace) => ({
  async list() {
    return readdirSync(workspace.scope.paths.skills, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
  },
});

const USER = 'local';
const trash: string[] = [];

/**
 * 一个真的数据根。
 *
 * `realpathSync` 不能省：macOS 的 `tmpdir()` 本身是软链，不解析的话工作区根与
 * 解析出来的路径差一个前缀。
 */
function makeRuntime(): ProcessContext {
  const home = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'topos-doctor-')));
  trash.push(home);
  return createProcessContext({ home, homedir: home, env: { HOME: home } });
}

/** 在工作区里真建一个技能目录。技能的事实是盘上的目录，不是配置里的一行。 */
async function plant(runtime: ProcessContext, workspaceId: string, name: string): Promise<void> {
  const workspace = await openWorkspaceContext(runtime, {
    userId: USER,
    workspaceId,
    createIfMissing: true,
  });
  try {
    // 目录位置**问布局要**而不是在测试里抄一份：抄下来的路径与实现各改各的，
    // 而两者不一致时这条用例只会静静地变成"什么都没验"。
    const dir = path.join(runtime.layout.workspace(USER, workspaceId).skills, name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'SKILL.md'), '# 一份技能\n');
  } finally {
    workspace.dispose();
  }
}

afterEach(async () => {
  await Promise.all(
    trash.splice(0).map((dir) => rm(dir, { recursive: true, force: true }).catch(() => undefined)),
  );
});

describe('工作区在的时候', () => {
  it('大量长名称不会使整份诊断详情超过协议长度限制', async () => {
    const runtime = makeRuntime();
    try {
      for (let index = 0; index < 30; index += 1) {
        await plant(runtime, 'ws-a', `${'a'.repeat(180)}-${index}`);
      }
      const report = await collectSkillDiagnostic({
        process: runtime,
        adapters: { host: { userId: USER, selectedWorkspaceId: 'ws-a' } },
      } as never);
      expect(report.names.join('、').length).toBeGreaterThan(4096);
      expect(report.presentation?.detail?.length).toBeGreaterThan(0);
      expect(report.presentation?.detail?.length).toBeLessThanOrEqual(4096);
      expect(report.presentation?.detail).toContain(report.names[0]);
    } finally {
      runtime.dispose();
    }
  });
  it('已发现的技能名称进入可展开的诊断详情', async () => {
    const runtime = makeRuntime();
    const name = 'alpha-skill';
    try {
      await plant(runtime, 'ws-a', name);
      const report = await collectSkillDiagnostic({
        process: runtime,
        adapters: { host: { userId: USER, selectedWorkspaceId: 'ws-a' } },
      } as never);
      expect(report.discovered).toBe(true);
      expect(report.names).toContain(name);
      expect(report.presentation?.detail).toContain(name);
    } finally {
      runtime.dispose();
    }
  });
  it('工作区里的技能被列出来', async () => {
    const runtime = makeRuntime();
    try {
      await plant(runtime, 'ws-a', 'alpha-skill');

      const facts = await probeSkills({
        runtime,
        userId: USER,
        workspaceId: 'ws-a',
        skillsOf: listWorkspaceSkills,
      });

      expect(facts.discovered).toBe(true);
      expect([...facts.names]).toContain('alpha-skill');
    } finally {
      runtime.dispose();
    }
  });

  /**
   * "列成功了"与"列失败了"是两条不同的事实，说明也必须不同。
   *
   * **「一个技能都没有」那一支此前够不到**：来源写死成 `workspace.skills`，
   * 而那一份把包自带的十几个也叠了进来，清空工作区目录仍然非空。来源改由调用方
   * 给之后它够得到了，因此下面补了一条——那条口子可以从
   * `openspec/changes/topos-observability/tasks.md` 里划掉。
   */
  it('发现成功与发现失败给出的不是同一句说明', async () => {
    const runtime = makeRuntime();
    try {
      await plant(runtime, 'ws-a', 'alpha-skill');

      const found = await probeSkills({
        runtime,
        userId: USER,
        workspaceId: 'ws-a',
        skillsOf: listWorkspaceSkills,
      });
      const failed = await probeSkills({
        runtime,
        userId: USER,
        workspaceId: 'never-created',
        skillsOf: listWorkspaceSkills,
      });

      expect(found.detail).not.toBe(failed.detail);
    } finally {
      runtime.dispose();
    }
  });

  /**
   * **「探到了、但一个都没有」与「压根没探到」是两条不同的事实。**
   *
   * 合成一句的后果是用户分不清"我该去装一个技能"和"我这个工作区名字写错了"，
   * 而这两件事的处置完全不同。
   */
  it('一个技能都没有时仍报发现成功，说明与发现失败那一句不同', async () => {
    const runtime = makeRuntime();
    try {
      // 建出工作区但不放任何技能：`plant` 之外的这一步是刻意的。
      const workspace = await openWorkspaceContext(runtime, {
        userId: USER,
        workspaceId: 'empty',
        createIfMissing: true,
      });
      mkdirSync(workspace.scope.paths.skills, { recursive: true });
      workspace.dispose();

      const empty = await probeSkills({
        runtime,
        userId: USER,
        workspaceId: 'empty',
        skillsOf: listWorkspaceSkills,
      });
      const missing = await probeSkills({
        runtime,
        userId: USER,
        workspaceId: 'never-created',
        skillsOf: listWorkspaceSkills,
      });

      expect([empty.discovered, [...empty.names]]).toEqual([true, []]);
      expect(empty.detail).not.toBe(missing.detail);
    } finally {
      runtime.dispose();
    }
  });

  it('列的是点名的那个工作区，不是永远看第一个', async () => {
    const runtime = makeRuntime();
    try {
      await plant(runtime, 'other', 'not-here');
      await plant(runtime, 'chosen', 'only-here');

      const facts = await probeSkills({
        runtime,
        userId: USER,
        workspaceId: 'chosen',
        skillsOf: listWorkspaceSkills,
      });

      expect([...facts.names]).toContain('only-here');
      expect([...facts.names]).not.toContain('not-here');
    } finally {
      runtime.dispose();
    }
  });
});

describe('工作区不在的时候', () => {
  it('如实报发现失败，且说明不为空', async () => {
    const runtime = makeRuntime();
    try {
      const facts = await probeSkills({
        runtime,
        userId: USER,
        workspaceId: 'never-created',
        skillsOf: listWorkspaceSkills,
      });

      expect([facts.discovered, [...facts.names]]).toEqual([false, []]);
      expect(facts.detail).not.toBe('');
    } finally {
      runtime.dispose();
    }
  });

  /**
   * **自检不该有副作用。**
   *
   * 建出来的话，「这个工作区不存在」这条事实会在第一次自检之后永远为假，
   * 而用户看到的是一个自己从没建过、也不知道从哪来的工作区。
   */
  it('探完之后那个工作区仍然不存在——不许顺手建出来', async () => {
    const runtime = makeRuntime();
    try {
      await probeSkills({
        runtime,
        userId: USER,
        workspaceId: 'never-created',
        skillsOf: listWorkspaceSkills,
      });

      await expect(
        openWorkspaceContext(runtime, {
          userId: USER,
          workspaceId: 'never-created',
          createIfMissing: false,
        }),
      ).rejects.toThrow();
    } finally {
      runtime.dispose();
    }
  });
});
