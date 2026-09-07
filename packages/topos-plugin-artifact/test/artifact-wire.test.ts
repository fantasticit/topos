import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { DEFAULT_TOOL_KINDS } from '@topos/core';
import { beginRun, createAgent, openSessionContext } from '@core/composition/index';
import type { RunContext } from '@core/composition/index';
import type { AgentEvent } from '@core/protocol/events';

import { DEFAULT_DRAFTS_DIRNAME, DEFAULT_OUTPUT_DIRNAME, OUTPUT_COLLECT_LIMIT } from '@/artifact';
import { ARTIFACT_TOOL_NAMES } from '@/tools';
import { ARTIFACT_COLLECT_SKIPPED_CODE, artifactLibraryFor } from '@/runtime';
import { collectFailedMessageOf, skippedMessageOf } from '@/register';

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

/**
 * 照宿主的形状开下一次运行：**每轮一个新的会话上下文**，`sessionId` 沿用同一个。
 *
 * `topos-host/src/run-driver.ts` 每收到一次提交就 `openSessionContext(...)`、跑完
 * `dispose()`。用例里若复用同一个会话对象，按对象身份记的抑制会显得有效，而在真实
 * 宿主里一条都拦不住。
 *
 * **这里不 `dispose()`**：要复现的是"每轮换一个对象"，而释放语义会连带收走这条会话
 * 上挂着的东西，把用例变成在测另一件事。夹具收尾时整个临时区一起删。
 */
function nextRun(current: AgentFixture, sessionId: string, runId: string): RunContext {
  return beginRun(openSessionContext(current.workspace, { sessionId }), { runId });
}

/**
 * 在**另一次运行**上装同一套接线。夹具只 `beginRun` 一次，而"用户又说了一句"在生产里
 * 是一次新运行——抑制作用域那几条用例必须自己造出第二次运行，否则它们测不到自己声称
 * 的那件事。配置与 `AgentFixture.agent` 一字不差，只换了运行。
 */
function agentOn(current: AgentFixture, run: RunContext) {
  return createAgent(run, {
    modelName: 'topos-test-model',
    deploymentMode: 'workspace-write',
    requiredEnforcement: 'full',
    events: (event: AgentEvent) => current.events.push(event),
    retry: { baseDelayMs: 0, sleep: async () => {} },
    ...wiring(),
  });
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
    /*
     * **断言结构，不钉文案字面**（`rules/user-facing-copy.md` 末节）：级别、留痕码，
     * 以及用户判断这件事所需的两个数——目录里有多少份、上限是多少。措辞改一个词就红
     * 的用例守不住任何东西，只会让下一次改文案连带改用例。
     */
    expect(notice).toMatchObject({ level: 'warn', code: ARTIFACT_COLLECT_SKIPPED_CODE });
    expect(notice?.message).toContain(String(OUTPUT_COLLECT_LIMIT + 1));
    expect(notice?.message).toContain(String(OUTPUT_COLLECT_LIMIT));
  });

  /*
   * **这条提醒不能每问一句就来一条。**
   *
   * 收录挂在每一轮末尾，而交付目录是工作区级的：目录一天不整理，用户此后的每一句话
   * 底下都会挂一条同样的黄条——那本身就是这次要消灭的那种刷屏。份数变了再说一次，
   * 因为那说明目录真的动过、上一句已经不准了。
   */
  it('同一条会话里说完一次就不再重复，份数变了才再说一次', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const outDir = floodOutputDir(fixture, OUTPUT_COLLECT_LIMIT + 1);

    /*
     * **必须照宿主的真实形状造第二轮**：桌面端每收到一次提交就 `openSessionContext` 开
     * 一个新的会话上下文、跑完 `dispose`（`topos-host/src/run-driver.ts`），所以「同一条
     * 会话」在对象身份上**不是同一个对象**。
     *
     * 这条用例此前两次都跑在夹具那一个 `RunContext` 上，于是把抑制的键换成运行照样绿；
     * 后来改成同一个 `SessionContext` 上开两个运行，又漏掉了"会话对象每轮都换"这件事，
     * 结果按对象身份记的抑制在桌面端一条都拦不住——两次假绿都出在构造上。
     */
    await fixture.agent(wiring()).start({ input: userInput('第一句') });
    await agentOn(fixture, nextRun(fixture, 's1', 'r2')).start({ input: userInput('第二句') });
    expect(skipNoticesOf(fixture)).toHaveLength(1);

    fs.writeFileSync(path.join(outDir, 'pkg', 'node_modules', 'extra.js'), '又多了一份');
    await agentOn(fixture, nextRun(fixture, 's1', 'r3')).start({ input: userInput('第三句') });

    expect(skipNoticesOf(fixture)).toHaveLength(2);
  });

  /*
   * **抑制的作用域必须和消息能被看见的作用域一样大。**
   *
   * 这条通知走 `config.events`，那是**会话级**出口。按工作区抑制的话，同一个工作区里
   * 第二条会话永远收不到这句话——用户新开一个任务，交付目录整批不收，屏幕上一个字都
   * 没有；子代理更狠：它的事件出口是 `undefined`，而子会话开在同一个工作区对象上，
   * 于是它先占掉名额、把通知发进空出口，父运行随后被判成"已经说过"。
   */
  it('换一条会话要重新说一次——那是另一个人在另一处看屏幕', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    floodOutputDir(fixture, OUTPUT_COLLECT_LIMIT + 1);

    await fixture.agent(wiring()).start({ input: userInput('第一条会话') });
    await agentOn(fixture, nextRun(fixture, 's2', 'r9')).start({
      input: userInput('第二条会话'),
    });

    expect(skipNoticesOf(fixture)).toHaveLength(2);
  });

  /*
   * **用户照着提示整理干净之后，这件事就翻篇了。**
   *
   * 少了这一条复位，份数一旦被记住就是终身的：整理干净、再次灌满时得到的是一片沉默，
   * 而那正是本包在上一条用例里立下的规矩（挡下来必须有一句话）反过来。
   */
  it('中间正常收录过一次之后，再超限要重新说', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const outDir = floodOutputDir(fixture, OUTPUT_COLLECT_LIMIT + 1);
    const extra = path.join(
      outDir,
      'pkg',
      'node_modules',
      `dep-${String(OUTPUT_COLLECT_LIMIT)}.js`,
    );

    await fixture.agent(wiring()).start({ input: userInput('第一句') });
    expect(skipNoticesOf(fixture)).toHaveLength(1);

    // 用户按提示把多出来的那份移走：这一轮正常收录。
    fs.rmSync(extra);
    await agentOn(fixture, nextRun(fixture, 's1', 'r2')).start({ input: userInput('整理好了') });

    // 又灌回去：这是一件新的事，必须重新说。
    fs.writeFileSync(extra, '又放回来了');
    await agentOn(fixture, nextRun(fixture, 's1', 'r3')).start({ input: userInput('第三句') });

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

/**
 * **两条通知的结构，不是它们的措辞。**
 *
 * `rules/user-facing-copy.md` 要求错误消息三段齐，且"为什么"那一格不许是异常串。钉
 * 文案字面的用例守不住这件事（改一个词就红，而结构错了照样绿），所以判据落在位置上：
 * 原始错误必须排在"下一步"之后，且两条都用界面正式名称。
 */
describe('挡下与扫不动这两条通知的结构', () => {
  it('原始错误排在下一步之后，不占"为什么"那一格', () => {
    const detail = 'EACCES: permission denied';
    const message = collectFailedMessageOf('out', new Error(detail));

    /*
     * **钉的是段落标记与它的位置，不是措辞。**
     *
     * 两个失败模式都要避开：只写 `indexOf(a) < indexOf(b)`，锚点被改掉时 `indexOf`
     * 返回 -1，断言退化成恒真；而把那句「下一轮会再扫一次」写进断言，又等于拿文案去
     * 守文案（`rules/user-facing-copy.md` 末节明令禁止），改个说法就红。
     *
     * `原始错误：` 是这条消息的**结构**——它必须在最后，前面留给人话。这么写，措辞
     * 怎么改都不红，而把异常串挪回"为什么"那一格当场红。
     */
    expect(message.endsWith(`原始错误：${detail}`)).toBe(true);
  });

  it('两条通知都说得出下一步，且都不把内部说法抛给用户', () => {
    const skipped = skippedMessageOf('out', { files: 12843, limit: OUTPUT_COLLECT_LIMIT });
    const failed = collectFailedMessageOf('out', new Error('boom'));

    for (const message of [skipped, failed]) {
      // 第三段：一个此刻真能做的动作。
      expect(/移出该目录|请确认该目录/u.test(message)).toBe(true);
      /*
       * 术语表：这件东西在界面上叫「产物」。**正面断言**——只禁「交付物」一个词的话，
       * 换成「工件」照样绿（实测过），而术语表要求的是用那一个正式名称。
       */
      expect(message).toContain('产物');
      expect(message).not.toContain('交付物');
    }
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
