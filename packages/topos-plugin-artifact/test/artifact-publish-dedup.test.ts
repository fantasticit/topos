/**
 * `artifact_publish` 的**发之前先搜**：同一份内容不许在资料库里变成第二条记录。
 *
 * 判据本来就有——`artifact/collect.ts` 收录约定输出目录时就是按摘要问
 * 「这份内容收过没有」，而且刻意不问是谁收的（`out/` 是工作区级目录）。缺的是
 * 这条判据**没有接到显式发布这条路上**：于是同一个文件被 `artifact_publish` 发两次、
 * 或者先被目录收录再被显式发布，资料库里就会并排躺着两条内容一模一样的条目。
 * 实测的表现是「out 里只有 4 份文件，资料库里显示了 6 份」的另一半。
 *
 * 这里钉三条：
 *  1. 内容相同即**跳过**，不新建条目，且**明说跳过了**——那句话是事后可查的证据；
 *  2. 已清理的墓碑不算数：内容已经没了，重新发布是对的；
 *  3. **显式声明 `supersedes` 时照发不误**：那是一次显式的版本决定，不是重复。
 */
import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { DEFAULT_OUTPUT_DIRNAME, type ArtifactRecord } from '@/artifact';
import { createArtifactLibrary, type ArtifactLibrary } from '@/library';
import {
  createLocalEventStore,
  makeAgentFixture,
  textStep,
  toolStep,
  userInput,
  type AgentFixture,
} from '@topos/core/testing';
import { artifactLibraryFor } from '@/runtime';
import { createArtifactPublishTool } from '@/tools';
import type { Tool, ToolContext } from '@topos/core';

import { makeFixture, type Fixture } from './support/tools';
import { wiring } from './support/wiring';

const ORIGIN = { sessionId: 'sess-1', runId: 'run-1' };

interface Harness {
  readonly base: Fixture;
  readonly library: ArtifactLibrary;
  readonly ctx: ToolContext;
  readonly publish: Tool;
}

let harness: Harness | undefined;

afterEach(() => {
  harness?.base.cleanup();
  harness = undefined;
});

function makeHarness(name: string): Harness {
  const base = makeFixture(name);
  let seq = 0;
  const library = createArtifactLibrary({
    workspaceId: 'ws-1',
    index: createLocalEventStore<ArtifactRecord>({ root: path.join(base.base, 'library') }),
    blobs: base.ctx.blobs,
    now: () => 1_700_000_000_000,
    newId: () => {
      seq += 1;
      return `art-${String(seq).padStart(3, '0')}`;
    },
  });
  return {
    base,
    library,
    ctx: base.ctx,
    publish: createArtifactPublishTool({ library, origin: ORIGIN, dir: DEFAULT_OUTPUT_DIRNAME }),
  };
}

let agentFixture: AgentFixture | undefined;

afterEach(async () => {
  await agentFixture?.cleanup();
  agentFixture = undefined;
});

/**
 * 经**真实 agent 循环**把几次 `artifact_publish` 放进同一步并发调度：
 * 走的是产线的调度器，而不是用例手里一个绕过调度的直接调用。
 */
async function publishTogether(
  label: string,
  inputs: readonly { readonly name: string; readonly contents: string }[],
) {
  agentFixture = await makeAgentFixture({
    attempts: [
      toolStep(
        inputs.map((input, index) => ({
          callId: `${label}-${String(index)}`,
          name: 'artifact_publish',
          input,
        })),
      ),
      textStep('完成'),
    ],
  });
  const fx = agentFixture;
  await fx.agent({ ...wiring() }).start({ input: userInput('发布') });
  const records = await fx.records();
  const results = inputs.map((_, index) => {
    const found = records.find(
      (record) => record.type === 'tool.result' && record.callId === `${label}-${String(index)}`,
    );
    if (found?.type !== 'tool.result') {
      throw new Error(`缺少 ${label}-${String(index)} 的工具结果`);
    }
    return found;
  });
  return {
    results,
    disk: (relative: string) => fs.readFileSync(path.join(fx.workspaceRoot, relative), 'utf8'),
    entries: await artifactLibraryFor(fx.workspace).search({
      includeHistory: true,
      includeCleaned: true,
    }),
  };
}

describe('artifact_publish 发之前先搜', () => {
  it('同一份内容发第二次不新建条目，且回话里说得出这是一次跳过', async () => {
    harness = makeHarness('publish-dup');

    const first = await harness.publish.execute(
      { name: 'report.md', contents: '# 结论' },
      harness.ctx,
    );
    const second = await harness.publish.execute(
      { name: 'report.md', contents: '# 结论' },
      harness.ctx,
    );

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    // 条目数才是判据：回话说什么都不影响资料库里躺着几条。
    const entries = await harness.library.search({ includeHistory: true, includeCleaned: true });
    expect(entries).toHaveLength(1);
    // 第二次必须指得出撞上的是谁——只说"已跳过"的话，模型无从判断该不该改名重发。
    expect(second.output).toContain(entries[0]?.artifact.id ?? '<none>');
    // **跳过的是入库，不是落盘**：用户可能早把交付目录里那份删了，"库里有"不等于"他手上有"。
    expect(harness.base.disk(`${DEFAULT_OUTPUT_DIRNAME}/report.md`)).toBe('# 结论');
  });

  it('跳过那一次照样把文件写回交付目录——库里有不等于用户手上有', async () => {
    harness = makeHarness('publish-dup-rewrite');
    await harness.publish.execute({ name: 'report.md', contents: '# 结论' }, harness.ctx);
    harness.base.remove(`${DEFAULT_OUTPUT_DIRNAME}/report.md`);

    const again = await harness.publish.execute(
      { name: 'report.md', contents: '# 结论' },
      harness.ctx,
    );

    expect(again.ok).toBe(true);
    expect(harness.base.disk(`${DEFAULT_OUTPUT_DIRNAME}/report.md`)).toBe('# 结论');
  });

  it('同一份 path 重试也会恢复交付目录，不会被同轮歧义保护误拒', async () => {
    harness = makeHarness('publish-path-rewrite');
    harness.base.file('source/report.md', '# 路径结论');
    await harness.publish.execute({ name: 'report.md', path: 'source/report.md' }, harness.ctx);
    harness.base.remove(`${DEFAULT_OUTPUT_DIRNAME}/report.md`);

    const again = await harness.publish.execute(
      { name: 'report.md', path: 'source/report.md' },
      harness.ctx,
    );

    expect(again.ok).toBe(true);
    expect(harness.base.disk(`${DEFAULT_OUTPUT_DIRNAME}/report.md`)).toBe('# 路径结论');
    expect(
      await harness.library.search({ includeHistory: true, includeCleaned: true }),
    ).toHaveLength(1);
  });

  it('产线并发调度同名不同内容时只允许第一份落盘和入库', async () => {
    const run = await publishTogether('publish-concurrent-name', [
      { name: 'report.md', contents: '第一段' },
      { name: 'report.md', contents: '第二段' },
    ]);

    expect(run.results.map((one) => !one.isError)).toEqual([true, false]);
    expect(run.results[1]?.output).toContain('本次没有覆盖磁盘');
    expect(run.disk(`${DEFAULT_OUTPUT_DIRNAME}/report.md`)).toBe('第一段');
    expect(run.entries).toHaveLength(1);
  });

  it('产线并发调度的名称别名归一到同一落点时也不能绕过保护', async () => {
    const run = await publishTogether('publish-concurrent-alias', [
      { name: 'reports\\report.md', contents: '第一段' },
      { name: 'reports/report.md', contents: '第二段' },
    ]);

    expect(run.results.map((one) => !one.isError)).toEqual([true, false]);
    expect(run.disk(`${DEFAULT_OUTPUT_DIRNAME}/reports/report.md`)).toBe('第一段');
    expect(run.entries).toHaveLength(1);
  });

  it('改名重发同样不新建条目：同一份东西并排成两条，与目录收录的判据一字不差', async () => {
    harness = makeHarness('publish-dup-rename');

    await harness.publish.execute({ name: 'report.md', contents: '# 结论' }, harness.ctx);
    const again = await harness.publish.execute(
      { name: '最终结论.md', contents: '# 结论' },
      harness.ctx,
    );

    expect(again.ok).toBe(true);
    expect(
      await harness.library.search({ includeHistory: true, includeCleaned: true }),
    ).toHaveLength(1);
  });

  it('内容真的变了就照常发布，去重不能把新版本吃掉', async () => {
    harness = makeHarness('publish-changed');
    const first = await harness.publish.execute(
      { name: 'report.md', contents: '# 初稿' },
      harness.ctx,
    );

    const nextRun = createArtifactPublishTool({
      library: harness.library,
      origin: { sessionId: 'sess-1', runId: 'run-2' },
      dir: DEFAULT_OUTPUT_DIRNAME,
    });
    const second = await nextRun.execute({ name: 'report.md', contents: '# 定稿' }, harness.ctx);

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    expect(
      await harness.library.search({ includeHistory: true, includeCleaned: true }),
    ).toHaveLength(2);
    // 交付目录里是最新那一版：同名重发就是覆盖，用户手上不该留着初稿。
    expect(harness.base.disk(`${DEFAULT_OUTPUT_DIRNAME}/report.md`)).toBe('# 定稿');
  });

  /**
   * **只提示，不自动串链**（design D4：宁可多列，不可错并）。工具绝不替模型填
   * `supersedes`，但也不能把「已经有一个同名产物」咽下去——咽下去的话模型不知道有旧版
   * 可取代，只会一版一版并排堆着，而用户看到的就是同一份东西的一串副本。
   */
  it('存在同名旧版时点名它的标识，但不自动串链', async () => {
    harness = makeHarness('publish-same-name');
    await harness.publish.execute({ name: 'report.md', contents: '# 初稿' }, harness.ctx);
    const older = (await harness.library.search())[0]?.artifact.id ?? '<none>';
    const nextRun = createArtifactPublishTool({
      library: harness.library,
      origin: { sessionId: 'sess-1', runId: 'run-2' },
      dir: DEFAULT_OUTPUT_DIRNAME,
    });

    const second = await nextRun.execute({ name: 'report.md', contents: '# 定稿' }, harness.ctx);

    expect(second.output).toContain(older);
    // 两条都是各自链的最新一环——没有任何一条被悄悄串到另一条上。
    expect(await harness.library.search()).toHaveLength(2);
  });

  it('显式声明 supersedes 时照发不误——那是一次版本决定，不是重复发布', async () => {
    harness = makeHarness('publish-supersedes');
    await harness.publish.execute({ name: 'report.md', contents: '# 结论' }, harness.ctx);
    const head = (await harness.library.search())[0]?.artifact.id ?? '';

    const second = await harness.publish.execute(
      { name: 'report.md', contents: '# 结论', supersedes: head },
      harness.ctx,
    );

    expect(second.ok).toBe(true);
    const all = await harness.library.search({ includeHistory: true, includeCleaned: true });
    expect(all).toHaveLength(2);
  });

  it('取代一个不存在的产物是一次可读的失败，但文件已经落了盘，如实说出来', async () => {
    harness = makeHarness('publish-supersedes-missing');

    const bad = await harness.publish.execute(
      { name: 'report.md', contents: '# 结论', supersedes: 'art-nope' },
      harness.ctx,
    );

    expect(bad.ok).toBe(false);
    expect(bad.output).toContain('art-nope');
    expect(bad.output).toContain(`${DEFAULT_OUTPUT_DIRNAME}/report.md`);
    expect(await harness.library.search()).toEqual([]);
    expect(harness.base.disk(`${DEFAULT_OUTPUT_DIRNAME}/report.md`)).toBe('# 结论');
  });

  it('已清理的墓碑不算「已经有了」：内容已经没了，重新发布是对的', async () => {
    harness = makeHarness('publish-cleaned');
    await harness.publish.execute({ name: 'report.md', contents: '# 结论' }, harness.ctx);
    await harness.library.sweep({
      policy: { maxAgeMs: 1, supersededMaxAgeMs: 1, maxCount: 500, maxBytes: 1_000_000 },
      now: 1_700_000_100_000,
    });

    const again = await harness.publish.execute(
      { name: 'report.md', contents: '# 结论' },
      harness.ctx,
    );

    expect(again.ok).toBe(true);
    const live = await harness.library.search({ includeHistory: true, includeCleaned: false });
    expect(live).toHaveLength(1);
  });
});
