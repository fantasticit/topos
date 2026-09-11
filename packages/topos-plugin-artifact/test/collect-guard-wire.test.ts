import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { COLLECT_ROUND_LIMIT, DEFAULT_OUTPUT_DIRNAME } from '@/artifact';
import { ARTIFACT_COLLECT_LIMITED_CODE } from '@/runtime';
import { artifactLibraryFor } from '@/runtime';

import { wiring } from './support/wiring';
import { textStep, userInput } from './support/loop';
import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';

/**
 * **Wire**：两道护栏真的接在了轮次末的收录器上，而不是两个没人调用的常量。
 *
 * 这个仓出现过「有实现、有用例、有导出，全仓零调用者」，因此判据必须走完整条链：
 * 从组合根装起 → 跑一轮 → 看资料库里到底有什么、事件出口上到底说了什么。
 *
 * 交付目录里的内容**在运行开始前就摆好**：收录器扫的是轮次末的目录状态，
 * 让模型逐个写 501 个文件既慢又与被测行为无关。
 */
let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

function seedOutputDir(root: string, count: number): void {
  const dir = path.join(root, DEFAULT_OUTPUT_DIRNAME);
  fs.mkdirSync(dir, { recursive: true });
  for (let index = 0; index < count; index += 1) {
    fs.writeFileSync(
      path.join(dir, `part-${String(index).padStart(4, '0')}.txt`),
      `第 ${index} 份`,
    );
  }
}

describe('交付目录的护栏接在轮次终止上', () => {
  it('超出单轮上限时收满即停，并从事件出口发一条说得出下一步的通知', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好了。')] });
    seedOutputDir(fixture.workspaceRoot, COLLECT_ROUND_LIMIT + 3);

    await fixture.agent(wiring()).start({ input: userInput('收个尾') });

    const found = await artifactLibraryFor(fixture.workspace).search({ limit: 10_000 });
    expect(found).toHaveLength(COLLECT_ROUND_LIMIT);
    const notice = fixture.events.find(
      (event) => event.type === 'notice' && event.code === ARTIFACT_COLLECT_LIMITED_CODE,
    );
    /*
     * **必须有这一条。** 静默少收几份的形态是：用户在资料库里数不齐，只能以为那几份
     * 根本没生成，而没有任何一处说得出为什么。
     */
    expect(notice).toBeDefined();
    // 剩下几份要如实说，措辞本身不钉（`no-presentation-assertion` 与措辞规则）。
    expect(notice?.type === 'notice' ? notice.message : '').toContain('3');
  });

  it('没超上限时不发这条通知：它是异常路径的交代，不是每轮都响的噪声', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好了。')] });
    seedOutputDir(fixture.workspaceRoot, 3);

    await fixture.agent(wiring()).start({ input: userInput('收个尾') });

    expect(await artifactLibraryFor(fixture.workspace).search()).toHaveLength(3);
    expect(
      fixture.events.some(
        (event) => event.type === 'notice' && event.code === ARTIFACT_COLLECT_LIMITED_CODE,
      ),
    ).toBe(false);
  });

  it('忽略清单里的东西一件都不进资料库，同目录的真交付照进', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好了。')] });
    const dir = path.join(fixture.workspaceRoot, DEFAULT_OUTPUT_DIRNAME);
    fs.mkdirSync(path.join(dir, 'site', 'node_modules', 'left-pad'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.DS_Store'), '  ');
    fs.writeFileSync(path.join(dir, 'site', 'node_modules', 'left-pad', 'index.js'), 'x');
    fs.writeFileSync(path.join(dir, 'site', 'index.html'), '<!doctype html>');

    await fixture.agent(wiring()).start({ input: userInput('收个尾') });

    const names = (await artifactLibraryFor(fixture.workspace).search()).map(
      (entry) => entry.artifact.name,
    );
    expect(names).toEqual(['site/index.html']);
  });
});
