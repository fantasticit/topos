import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { DEFAULT_TOOL_KINDS } from '@topos/core';
import type { AgentEvent } from '@core/protocol/events';

import { DEFAULT_DRAFTS_DIRNAME, DEFAULT_OUTPUT_DIRNAME, OUTPUT_COLLECT_LIMIT } from '@/artifact';
import { ARTIFACT_TOOL_NAMES } from '@/tools';
import { ARTIFACT_COLLECT_SKIPPED_CODE, artifactLibraryFor } from '@/runtime';

import { wiring } from './support/wiring';

import { textStep, toolStep, userInput } from './support/loop';
import type { ScriptedAttempt } from './support/model';
import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';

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

/** 往交付目录里灌 `count` 份文件（一棵依赖树的形状），返回该目录。 */
function floodOutputDir(current: AgentFixture, count: number): string {
  const outDir = path.join(current.workspaceRoot, DEFAULT_OUTPUT_DIRNAME);
  fs.mkdirSync(path.join(outDir, 'pkg', 'node_modules'), { recursive: true });
  for (let index = 0; index < count; index += 1) {
    fs.writeFileSync(
      path.join(outDir, 'pkg', 'node_modules', `dep-${String(index)}.js`),
      `第 ${String(index)} 份`,
    );
  }
  return outDir;
}

/** 这次跑下来发了几条「目录太大，没收」。 */
function skipNoticesOf(current: AgentFixture): readonly AgentEvent[] {
  return current.events.filter(
    (event) => event.type === 'notice' && event.code === ARTIFACT_COLLECT_SKIPPED_CODE,
  );
}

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

    await fixture.agent(wiring()).start({ input: userInput('把结论写进 out/report.md') });

    const found = await artifactLibraryFor(fixture.workspace).search();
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

    await fixture.agent(wiring()).start({ input: userInput('干活') });

    const names = (await artifactLibraryFor(fixture.workspace).search()).map(
      (entry) => entry.artifact.name,
    );
    expect(names).toEqual(['kept.txt']);
  });

  it('产物内容是快照：运行结束后再改工作区里的原文件，产物纹丝不动', async () => {
    fixture = await makeAgentFixture({ attempts: writesOutput('a.txt', '产出时的内容') });
    await fixture.agent(wiring()).start({ input: userInput('干活') });

    fs.writeFileSync(
      path.join(fixture.workspaceRoot, DEFAULT_OUTPUT_DIRNAME, 'a.txt'),
      '事后被改掉的内容',
    );

    const [entry] = await artifactLibraryFor(fixture.workspace).search();
    const content = await artifactLibraryFor(fixture.workspace).fetch(entry?.artifact.id ?? '');
    expect(new TextDecoder().decode(content)).toBe('产出时的内容');
  });

  it('收录器随运行摘掉：跑完之后再改 out/ 也不会有人来收', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('什么都不用做。')] });
    const outDir = path.join(fixture.workspaceRoot, DEFAULT_OUTPUT_DIRNAME);
    await fixture.agent(wiring()).start({ input: userInput('闲聊') });

    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, '事后.txt'), '运行早就结束了');

    expect(await artifactLibraryFor(fixture.workspace).search()).toEqual([]);
    // 拦截器也没留在进程级总线上——留着就是一次泄漏。
    expect(
      fixture.runtime.registry.events.listenerCount({
        domain: 'agent',
        name: 'turn-stopping',
        mode: 'waterfall',
      }),
    ).toBe(0);
  });

  /*
   * **交付目录被灌满时，那一轮的通知是用户唯一能看见的东西。**
   *
   * 实测原话「在工作区随便放个文件，对话内容就展示错乱了」：放进交付目录的是一个解压
   * 出来的整包，一轮结束后每个文件都成了一件产物，转录里那一轮下面挂了几千行文件名。
   * 闸门本身在 `artifact/collect.ts` 上锁着；这里锁的是**接线**——挡下来之后必须有一句
   * 话送到用户面前，否则现象从"刷屏"变成"什么都没发生"，而后者一样查不出原因。
   */
  it('交付目录里的文件数超过上限时整批不收，并把原因送到用户面前', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('看一眼就好。')] });
    floodOutputDir(fixture, OUTPUT_COLLECT_LIMIT + 1);

    await fixture.agent(wiring()).start({ input: userInput('随便聊聊') });

    expect(await artifactLibraryFor(fixture.workspace).search()).toEqual([]);
    const notice = fixture.events.find(
      (event): event is Extract<AgentEvent, { type: 'notice' }> =>
        event.type === 'notice' && event.code === ARTIFACT_COLLECT_SKIPPED_CODE,
    );
    expect(notice).toMatchObject({ level: 'warn' });
    // 三段式（`rules/user-facing-copy.md`）：本轮的结果、为什么、下一步做什么。
    expect(notice?.message).toContain(String(OUTPUT_COLLECT_LIMIT + 1));
    expect(notice?.message).toContain('未收录任何产物');
    expect(notice?.message).toContain('移出该目录');
  });

  /*
   * **这条提醒不能每问一句就来一条。**
   *
   * 收录挂在每一轮末尾，而交付目录是工作区级的：目录一天不整理，用户此后的每一句话
   * 底下都会挂一条同样的黄条——那本身就是这次要消灭的那种刷屏。份数变了再说一次，
   * 因为那说明目录真的动过、上一句已经不准了。
   */
  it('目录没动过时这条提醒不重复，份数变了才再说一次', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const outDir = floodOutputDir(fixture, OUTPUT_COLLECT_LIMIT + 1);

    await fixture.agent(wiring()).start({ input: userInput('第一句') });
    await fixture.agent(wiring()).start({ input: userInput('第二句') });
    expect(skipNoticesOf(fixture)).toHaveLength(1);

    fs.writeFileSync(path.join(outDir, 'pkg', 'node_modules', 'extra.js'), '又多了一份');
    await fixture.agent(wiring()).start({ input: userInput('第三句') });

    expect(skipNoticesOf(fixture)).toHaveLength(2);
  });

  it('关掉自动收录后，写进 out/ 的文件不再成为产物', async () => {
    fixture = await makeAgentFixture({ attempts: writesOutput('a.txt', 'x') });

    await fixture
      .agent(wiring({ artifact: { outputDir: false } }))
      .start({ input: userInput('干活') });

    expect(await artifactLibraryFor(fixture.workspace).search()).toEqual([]);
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

    await fixture
      .agent(wiring({ artifact: { outputDir: 'deliver' } }))
      .start({ input: userInput('干活') });

    expect(
      (await artifactLibraryFor(fixture.workspace).search()).map((e) => e.artifact.name),
    ).toEqual(['a.txt']);
  });
});

describe('产物工具面接在运行上', () => {
  /**
   * **判据是逐字相等，不是"包含"。**
   *
   * `arrayContaining` 只挡得住"装配少装了一个"，挡不住反方向——`ARTIFACT_TOOL_NAMES`
   * 里少写一个名字时它照样绿（一个更短的清单当然仍被包含）。而那张表是本包对外唯一
   * 「装了哪几个」的说法：`ArtifactToolName` 这个类型、以及任何拿它去比对的下游，
   * 都以它为准。实测过：把 `artifact_draft` 从表里删掉，全包 213 条一条都不红。
   *
   * 两边取交集再逐字比，两个方向就都焊住了：表里多写一个不存在的、装配少装一个、
   * 装配多装一个没进表的，任一种当场红。
   */
  it('四件套出现在模型看得见的工具表里，且与本包对外那张表逐字相等', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });

    const agent = fixture.agent(wiring());

    const installed = agent.tools
      .map((tool) => tool.name)
      .filter((name) => name.startsWith('artifact_'))
      .sort();
    expect(installed).toEqual([...ARTIFACT_TOOL_NAMES].sort());
  });

  it('模型调用 artifact_publish 之后，产物带的是「显式发布」而不是「收录」', async () => {
    fixture = await makeAgentFixture({
      attempts: [
        toolStep([
          { callId: 'c1', name: 'artifact_draft', input: { name: 'draft.md', contents: '草稿' } },
        ]),
        toolStep([
          {
            callId: 'c2',
            name: 'artifact_publish',
            input: { name: 'report.md', contents: '定稿', description: '交付版' },
          },
        ]),
        textStep('发布好了'),
      ],
    });

    await fixture.agent(wiring()).start({ input: userInput('写完并发布') });

    const [entry] = await artifactLibraryFor(fixture.workspace).search();
    expect(entry?.artifact.origin.via).toBe('publish');
    expect(entry?.artifact.origin.tool).toBe('artifact_publish');
    expect(entry?.artifact.description).toBe('交付版');
  });

  /**
   * **两条路在轮次末合流，不并排。**
   *
   * 新契约下 `artifact_publish` 自己把内容写进交付目录，而收录器在轮次末照样扫那个
   * 目录。若两者不按内容摘要合流，模型每交付一次，资料库里就并排躺着两条一模一样的
   * 条目——一条 `publish`（带描述与标签）、一条 `output-dir`（只有文件名）。
   * 那正是实测「out 里只有 4 份文件，资料库里显示了 6 份」的形态，而这次改动把它变成
   * 了**每次交付都会发生**的事，所以必须有一条用例焊住。
   */
  it('工具落进交付目录的那一份，轮次末不会被收录器再收一遍', async () => {
    fixture = await makeAgentFixture({
      attempts: [
        toolStep([
          {
            callId: 'c1',
            name: 'artifact_publish',
            input: { name: 'report.md', contents: '# 结论', labels: ['对外'] },
          },
        ]),
        textStep('交付完了'),
      ],
    });

    await fixture.agent(wiring()).start({ input: userInput('交付') });

    const all = await artifactLibraryFor(fixture.workspace).search({
      includeHistory: true,
      includeCleaned: true,
    });
    expect(all).toHaveLength(1);
    expect(all[0]?.artifact.origin.via).toBe('publish');
    // 文件确实落在交付目录里了——合流不是因为压根没写出去。
    expect(
      fs.existsSync(path.join(fixture.workspaceRoot, DEFAULT_OUTPUT_DIRNAME, 'report.md')),
    ).toBe(true);
  });

  /**
   * **本包装出来的每个工具，core 那张类别表里都得有一行。**
   *
   * 那张表（`DEFAULT_TOOL_KINDS`）决定界面画一行时用什么图标与危险度提示，而类别会随
   * `tool.started` / `tool.finished` **进只追加的会话日志**——漏一行不是画得难看，
   * 是往日志里写了一条错的事实（`other`），事后改实现也改不回已录的会话。
   *
   * 判据放在本包而不是 core：工具名的家在这里，core 那张表只是它的消费者。实测过，
   * 加 `artifact_draft` 时 core 全包 2204 条**一条都不红**——那张表的覆盖此前没有任何
   * 东西守着（`PowerShell` 那一行是唯一有专门用例的）。这条把本包这四个补上；
   * 别的包各自那几个仍然没人守，那笔账不在这里还。
   */
  it('四件套在 core 的类别表里各有一行，没有一个退化成 other', () => {
    // `defaultToolKind` 的兜底就是 `?? 'other'`，因此"表里没有这一行"与"类别是 other"
    // 是同一件事；直接看表，判据落在那张表本身而不是取值函数上。
    const missing = ARTIFACT_TOOL_NAMES.filter((name) => DEFAULT_TOOL_KINDS[name] === undefined);

    expect(missing).toEqual([]);
  });

  /**
   * **装配上换掉的目录名，工具真的跟着走。**
   *
   * 上面那条"可以换一个约定目录名"走的是收录器（模型用 `Write` 落进去），够不着
   * 工具这条路：`outputDirnameOf` 整个塌成常量它照样绿（实测过，213 条一条不红）。
   * 而这两条路必须落在**同一个目录**——不然一台把交付目录改名的机器上，工具写到 A、
   * 收录器扫 B，同一份东西会以两条记录并排出现，正是这次改动最该防的那个形态。
   */
  it('组合根换掉交付目录名之后，artifact_publish 也落在新目录里', async () => {
    fixture = await makeAgentFixture({
      attempts: [
        toolStep([
          {
            callId: 'c1',
            name: 'artifact_publish',
            input: { name: 'report.md', contents: '# 结论' },
          },
        ]),
        textStep('交付完了'),
      ],
    });

    await fixture
      .agent(wiring({ artifact: { outputDir: 'deliver' } }))
      .start({ input: userInput('交付') });

    expect(fs.existsSync(path.join(fixture.workspaceRoot, 'deliver', 'report.md'))).toBe(true);
    expect(
      fs.existsSync(path.join(fixture.workspaceRoot, DEFAULT_OUTPUT_DIRNAME, 'report.md')),
    ).toBe(false);
    // 仍然只有一条：工具与收录器扫的是同一个目录，按摘要合流。
    expect(
      await artifactLibraryFor(fixture.workspace).search({
        includeHistory: true,
        includeCleaned: true,
      }),
    ).toHaveLength(1);
  });

  /**
   * **草稿不进资料库。** 它落在另一个目录，收录器不扫那里——这一条守的是"两个工具
   * 的落点真的分开了"：把草稿目录写成交付目录的话，用户的资料库里会塞满脚本与日志。
   */
  it('artifact_draft 写的东西落在工作区里，但一条产物都不产生', async () => {
    fixture = await makeAgentFixture({
      attempts: [
        toolStep([
          {
            callId: 'c1',
            name: 'artifact_draft',
            input: { name: 'fetch.py', contents: 'print(1)' },
          },
        ]),
        textStep('脚本写好了'),
      ],
    });

    await fixture.agent(wiring()).start({ input: userInput('写个脚本') });

    expect(
      fs.existsSync(path.join(fixture.workspaceRoot, DEFAULT_DRAFTS_DIRNAME, 'fetch.py')),
    ).toBe(true);
    expect(await artifactLibraryFor(fixture.workspace).search()).toEqual([]);
    expect(fixture.events.filter((event) => event.type.startsWith('artifact.'))).toEqual([]);
  });
});

describe('资料库在工作区层', () => {
  it('同一工作区的下一次会话看得见上一次会话的产出', async () => {
    fixture = await makeAgentFixture({
      attempts: writesOutput('plan.md', '第一次会话的成果'),
      sessionId: 's1',
    });
    await fixture.agent(wiring()).start({ input: userInput('干活') });

    // 换一个会话，资料库还是同一个（它挂在工作区上，不在会话上）。
    const found = await artifactLibraryFor(fixture.workspace).search({ text: 'plan' });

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
