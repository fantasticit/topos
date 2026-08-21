/**
 * **派生出去的运行不继承运行时可写根。**
 *
 * 这一条此前住在 core 的 `test/composition/runtime-write-wiring.test.ts`——那时
 * `childAgentConfig` 还在 `src/composition/subagent.ts`。它跟着实现搬过来，判据一字未改。
 *
 * core 那一侧留下的是**可写口子本身**（它真的接到了 `Write` / `Edit` 上），
 * 与本条恰好是同一条线的两端：那边证明"开得出来"，这边证明"派生出去的拿不到"。
 */
import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { childAgentConfig } from '@/child';

import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';

const BASE = { deploymentMode: 'workspace-write', requiredEnforcement: 'full' } as const;

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

function themesOf(one: AgentFixture): string {
  const themes = path.join(one.home, 'desktop', 'themes');
  fs.mkdirSync(themes, { recursive: true });
  return themes;
}

describe('运行时可写根不往下继承', () => {
  /**
   * **这个口子只属于"用户直接在对话的那个 agent"。**
   *
   * 它的来源是宿主为"模型写得进新主题"开的（`run-driver.ts` 的
   * `[themesRoot(host.process.home)]`），与子代理、团队成员都无关；而
   * `guardRuntimeWritePath` 的签名里**没有 policy**、全程不看模式——于是
   * 一个声明为 `read-only` 的专家，`...base` 原样带下去之后它的可写根与父代理
   * 一字不差（实测确认过）。派生出去的运行一律不继承，成员那边是同一个洞。
   */
  it('子代理不继承运行时可写根——只读专家没有理由去写桌面主题目录', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const themes = themesOf(fixture);
    const expert = {
      name: 'scout',
      description: '只读调研',
      toolNames: ['Read'],
      promptSections: [],
      tier: 'fast',
      mode: 'read-only',
    } as const;

    const child = childAgentConfig(
      { ...BASE, modelName: 'm', runtimeWritableRoots: [themes] } as never,
      expert as never,
    );

    expect(child.runtimeWritableRoots).toBeUndefined();
  });
});
