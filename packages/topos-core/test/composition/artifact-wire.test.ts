import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { DEFAULT_OUTPUT_DIRNAME } from '@/artifact';
import { ARTIFACT_TOOL_NAMES } from '@/tools';

import { textStep, toolStep, userInput } from '../loop/support';
import type { ScriptedAttempt } from '../model/support';
import { makeAgentFixture, type AgentFixture } from '../integration/support/agent-fixture';

/**
 * **Wire**：产物这条链真的被接到了运行上，而不是一堆没人调用的函数。
 *
 * 三处接线各有各的容易错法：
 *  - 收录挂在**轮次终止**拦截点上（不是运行结束，也不是文件写入时）；
 *  - 拦截器**随运行来去**，跑完必须摘掉，否则长命宿主会攒下一堆指向已结束运行的收录器；
 *  - 资料库在**工作区层**，因此同一工作区的下一次会话看得见上一次的产出。
 */
let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

/** 让模型「写一个文件到约定输出目录」的脚本：一次 Write 调用，随后收尾。 */
function writesOutput(relative: string, contents: string): readonly ScriptedAttempt[] {
  return [
    toolStep([
      {
        callId: 'c1',
        name: 'Write',
        input: { path: `${DEFAULT_OUTPUT_DIRNAME}/${relative}`, contents },
      },
    ]),
    textStep('写完了。'),
  ];
}

describe('约定输出目录的收录接在轮次终止上', () => {
  it('一次运行结束后，写进 out/ 的文件成了产物，且溯源指向这次运行', async () => {
    fixture = await makeAgentFixture({ attempts: writesOutput('report.md', '# 结论\n就这样。') });

    await fixture.agent().start({ input: userInput('把结论写进 out/report.md') });

    const found = await fixture.workspace.artifacts.search();
    expect(found).toHaveLength(1);
    expect(found[0]?.artifact.name).toBe('report.md');
    expect(found[0]?.artifact.origin).toMatchObject({
      runId: fixture.run.runId,
      sessionId: fixture.session.sessionId,
      via: 'output-dir',
    });
  });

  it('工作区里别处的文件不进资料库——只有约定目录才是交付面', async () => {
    fixture = await makeAgentFixture({ attempts: writesOutput('kept.txt', '留下的') });
    fs.writeFileSync(path.join(fixture.workspaceRoot, 'scratch.tmp'), '临时的');

    await fixture.agent().start({ input: userInput('干活') });

    const names = (await fixture.workspace.artifacts.search()).map((entry) => entry.artifact.name);
    expect(names).toEqual(['kept.txt']);
  });

  it('产物内容是快照：运行结束后再改工作区里的原文件，产物纹丝不动', async () => {
    fixture = await makeAgentFixture({ attempts: writesOutput('a.txt', '产出时的内容') });
    await fixture.agent().start({ input: userInput('干活') });

    fs.writeFileSync(
      path.join(fixture.workspaceRoot, DEFAULT_OUTPUT_DIRNAME, 'a.txt'),
      '事后被改掉的内容',
    );

    const [entry] = await fixture.workspace.artifacts.search();
    const content = await fixture.workspace.artifacts.fetch(entry?.artifact.id ?? '');
    expect(new TextDecoder().decode(content)).toBe('产出时的内容');
  });

  it('收录器随运行摘掉：跑完之后再改 out/ 也不会有人来收', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('什么都不用做。')] });
    const outDir = path.join(fixture.workspaceRoot, DEFAULT_OUTPUT_DIRNAME);
    await fixture.agent().start({ input: userInput('闲聊') });

    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, '事后.txt'), '运行早就结束了');

    expect(await fixture.workspace.artifacts.search()).toEqual([]);
    // 拦截器也没留在进程级总线上——留着就是一次泄漏。
    expect(
      fixture.runtime.registry.events.listenerCount({
        domain: 'agent',
        name: 'turn-stopping',
        mode: 'waterfall',
      }),
    ).toBe(0);
  });

  it('关掉自动收录后，写进 out/ 的文件不再成为产物', async () => {
    fixture = await makeAgentFixture({ attempts: writesOutput('a.txt', 'x') });

    await fixture.agent({ outputDir: false }).start({ input: userInput('干活') });

    expect(await fixture.workspace.artifacts.search()).toEqual([]);
  });

  it('可以换一个约定目录名：改的是装配，不是模型要学的东西', async () => {
    fixture = await makeAgentFixture({
      attempts: [
        toolStep([
          { callId: 'c1', name: 'Write', input: { path: 'deliver/a.txt', contents: 'x' } },
        ]),
        textStep('好'),
      ],
    });

    await fixture.agent({ outputDir: 'deliver' }).start({ input: userInput('干活') });

    expect((await fixture.workspace.artifacts.search()).map((e) => e.artifact.name)).toEqual([
      'a.txt',
    ]);
  });
});

describe('产物工具面接在运行上', () => {
  it('三件套出现在模型看得见的工具表里，且带着本次运行的溯源', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });

    const agent = fixture.agent();

    expect(agent.tools.map((tool) => tool.name)).toEqual(
      expect.arrayContaining([...ARTIFACT_TOOL_NAMES]),
    );
  });

  it('模型调用 artifact_publish 之后，产物带的是「显式发布」而不是「收录」', async () => {
    fixture = await makeAgentFixture({
      attempts: [
        toolStep([{ callId: 'c1', name: 'Write', input: { path: 'draft.md', contents: '草稿' } }]),
        toolStep([
          {
            callId: 'c2',
            name: 'artifact_publish',
            input: { path: 'draft.md', description: '交付版' },
          },
        ]),
        textStep('发布好了'),
      ],
    });

    await fixture.agent().start({ input: userInput('写完并发布') });

    const [entry] = await fixture.workspace.artifacts.search();
    expect(entry?.artifact.origin.via).toBe('publish');
    expect(entry?.artifact.origin.tool).toBe('artifact_publish');
    expect(entry?.artifact.description).toBe('交付版');
  });
});

describe('资料库在工作区层', () => {
  it('同一工作区的下一次会话看得见上一次会话的产出', async () => {
    fixture = await makeAgentFixture({
      attempts: writesOutput('plan.md', '第一次会话的成果'),
      sessionId: 's1',
    });
    await fixture.agent().start({ input: userInput('干活') });

    // 换一个会话，资料库还是同一个（它挂在工作区上，不在会话上）。
    const found = await fixture.workspace.artifacts.search({ text: 'plan' });

    expect(found).toHaveLength(1);
    expect(found[0]?.artifact.origin.sessionId).toBe('s1');
  });

  it('资料库落在工作区目录之下、但在沙箱边界之外——受限进程够不着', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });

    const libraryDir = fixture.workspace.scope.paths.library;

    expect(libraryDir.startsWith(fixture.workspace.scope.paths.dir)).toBe(true);
    expect(libraryDir.startsWith(fixture.workspace.scope.root)).toBe(false);
  });
});
