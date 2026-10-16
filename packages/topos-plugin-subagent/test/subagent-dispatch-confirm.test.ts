/**
 * **派子代理之前先问用户一句。**
 *
 * ## 这一档守的是什么
 *
 * `SubagentSpec.task` 是子代理**唯一**的输入（`types.ts`：它看不到父代理的历史），
 * 产出质量的方差几乎全部来自那一段文字。而它此前是发射后不管：模型写完一段说明，
 * 子代理立刻起跑，用户等在界面上看到卡片时，那段说明早就发出去了。
 *
 * ## 判据
 *
 * 五条，缺一不可：
 *
 *  1. **同意就照常派**——这一档不改变正常路径上的任何一件事；
 *  2. **不同意时一条工作项都不落**（与"未知专家名当场失败"那条同构：一次从来没派出去过
 *     的调用，不该在树上留下"派过"的证据）；
 *  3. **不同意的返回码是 `command-failed`**——它计入失败预算，否则模型可以对着同一件事
 *     反复弹窗骚扰用户；
 *  4. **用户写的理由原样回给模型**——那是它改写任务说明唯一能依据的东西；
 *  5. **不给 `ask` 的部署行为与今天一字不差**（与本仓"不给某个键即整块不装"同形）。
 *
 * 外加两条纪律：**参数没校验干净之前不打扰用户**，以及**「没有应答通道」不是「被否决」**
 * （协议 `requests.ts` 明写的那条：把两者混同，等于让无人值守环境永远表现得像被人否决）。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import type { InputRequest, InputResponder } from '@core/security/types';
import { resolveExpert } from '@core/expert/resolve';
import type { ExpertSource, ResolvedExpert } from '@core/expert/types';
import { createLocalEventStore } from '@core/store/local/event-store';
import type { EventStore } from '@core/store/types';
import type { Tool, ToolContext, ToolResult } from '@core/tools/types';
import { applyWorkOperation, createWorkStore, type WorkStore } from '@topos/plugin-work';

import { createSubagentRegistry, type SubagentLaunch } from '@/registry';
import { SUBAGENT_CONTAINER_ID, SUBAGENT_DISPATCH_CHOICES, createSubagentTools } from '@/tools';

import { DISPATCH_CONFIRM_WORDS } from './support/dispatch-words';

const CTX = {} as ToolContext;

/** 本组用例不测专家解析（那是 `subagent-unknown-expert.test.ts` 的活）：一律放行。 */
const ANY_EXPERT = async (): Promise<ResolvedExpert> => ({}) as ResolvedExpert;

/** 这位专家的简介与档位都是**真的**：确认卡要把这两样摆给用户看。 */
const SCOUT_DESCRIPTION = '大范围检索，读完给一份结论。';

const SCOUT = JSON.stringify({
  name: 'scout',
  description: SCOUT_DESCRIPTION,
  tools: ['Read'],
  mode: 'read-only',
});

const EXPERTS: ExpertSource = {
  list: async () => ['scout'],
  load: async (name: string) => (name === 'scout' ? SCOUT : null),
};

/** 与产线同一条解析路。拼错名字在这一步就被拦下，用户一次都不该被惊动。 */
const REAL_RESOLVER = (name: string): Promise<ResolvedExpert> =>
  resolveExpert({ name, source: EXPERTS, knownToolNames: ['Read'] });

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

/** 一个永远不自己结束的子代理执行。测的是"派没派出去"，不是"干得怎么样"。 */
function pendingLaunch(): SubagentLaunch {
  let stop: (() => void) | undefined;
  return {
    done: new Promise((resolve) => {
      stop = () => resolve({ ok: true, summary: '被叫停' });
    }),
    abort: () => stop?.(),
  };
}

interface Harness {
  readonly start: Tool;
  readonly work: WorkStore;
  /** 这一次装配里用户被问到的那些。**空表就是一次都没打扰过他**。 */
  readonly asked: readonly InputRequest[];
  readonly settleAll: () => Promise<void>;
}

/**
 * 一份**真的**工作项存储 + 真的账本。
 *
 * 替身在这里测不出东西：判据 2 问的正是"树上有没有落下痕迹"，而替身没有那棵树。
 */
async function makeStart(options: {
  readonly ask?: InputResponder;
  readonly resolveExpert?: (name: string) => Promise<ResolvedExpert>;
}): Promise<Harness> {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-dispatch-confirm-'));
  roots.push(root);
  const store = createLocalEventStore({ root }) as EventStore<unknown>;
  const work = createWorkStore({
    session: { sessionId: 's1', streamId: 'session-s1', store },
    workspaceStore: store,
    applyOperation: applyWorkOperation,
  });
  const stoppers: Array<() => void> = [];
  const registry = createSubagentRegistry({
    store: work,
    lifecycleId: 'life-1',
    launch: () => {
      const launch = pendingLaunch();
      stoppers.push(() => launch.abort());
      return launch;
    },
  });
  const asked: InputRequest[] = [];
  const ask = options.ask;
  const [start] = createSubagentTools({
    registry,
    work,
    newId: () => 'sub-1',
    experts: EXPERTS,
    resolveExpert: options.resolveExpert ?? ANY_EXPERT,
    ...(ask === undefined
      ? {}
      : {
          ask: (async (request, context) => {
            asked.push(request);
            return ask(request, context);
          }) satisfies InputResponder,
        }),
  });
  return {
    start: start as Tool,
    work,
    asked,
    settleAll: async () => {
      for (const stop of stoppers.splice(0)) {
        stop();
      }
      await registry.waitFor();
    },
  };
}

function run(tool: Tool, input: unknown): Promise<ToolResult> {
  return tool.execute(input, CTX);
}

/** 应答一句「同意」。桌面与命令行两端选中一个选项时递的都是这个形状。 */
const AGREE: InputResponder = async () => ({
  outcome: 'answered',
  choiceId: SUBAGENT_DISPATCH_CHOICES.yes,
  value: '开始执行',
});

describe('派子代理之前的那一次确认', () => {
  /** 与 `subagent-tools.test.ts` 那条互为两半：有 `ask` 才在描述里提确认。 */
  it('给了 ask，subagent_start 的描述里提到确认闸', async () => {
    const harness = await makeStart({ ask: AGREE });

    expect(DISPATCH_CONFIRM_WORDS.some((word) => harness.start.description.includes(word))).toBe(
      true,
    );
  });

  it('用户同意之后照常派：树上落下容器项与那一条子代理记录', async () => {
    const harness = await makeStart({ ask: AGREE });

    const result = await run(harness.start, { expert: 'scout', task: '把 A 模块读一遍' });
    await harness.settleAll();

    expect(result.ok).toBe(true);
    const items = await harness.work.load();
    expect(items.some((item) => item.id === SUBAGENT_CONTAINER_ID)).toBe(true);
    expect(items.some((item) => item.parentId === SUBAGENT_CONTAINER_ID)).toBe(true);
  });

  /**
   * **问得足够具体**：专家名与任务说明全文都要在那一句话里。
   *
   * 断言落在**递进去的那两个动态值**上，不落在措辞上——措辞是产品文案，
   * 改一次措辞不该让这条用例变红（`rules/user-facing-copy.md` 的最后一节）。
   */
  it('问的那一句里有专家名与任务说明全文，且给得出一个「同意」选项', async () => {
    const harness = await makeStart({ ask: AGREE });
    const task = '把 A 模块从入口到落盘读一遍，只回一句结论';

    await run(harness.start, { expert: 'scout', task });
    await harness.settleAll();

    const [request] = harness.asked;
    expect(request?.prompt).toContain('scout');
    expect(request?.prompt).toContain(task);
    expect(request?.choices?.map((choice) => choice.id)).toContain(SUBAGENT_DISPATCH_CHOICES.yes);
  });

  it('用户不同意时一条工作项都不落，且返回码计入失败预算', async () => {
    const harness = await makeStart({
      ask: async () => ({
        outcome: 'answered',
        choiceId: SUBAGENT_DISPATCH_CHOICES.no,
        value: '暂不执行',
      }),
    });

    const result = await run(harness.start, { expert: 'scout', task: '把 A 模块读一遍' });

    expect(result.ok).toBe(false);
    // **必须是 `command-failed`**：`invalid-input` 不计入失败预算，模型于是可以
    // 对着同一件事反复弹窗，而用户每拒绝一次都换来下一次打扰。
    expect(result.code).toBe('command-failed');
    expect(await harness.work.load()).toEqual([]);
    /*
     * **按钮名不是理由。** 两端在用户选中一个选项时递回来的 `value` 都是那个选项的
     * **标签**；把它当理由抄给模型，模型读到的是它自己刚才看到的按钮名，并会照着
     * 「暂不执行」四个字去改写任务说明。标签从这一次真的问出去的那道题上取，
     * 不写死——守的是"不把标签当理由"这条行为，不是那四个字长什么样。
     */
    const label = harness.asked[0]?.choices?.find(
      (choice) => choice.id === SUBAGENT_DISPATCH_CHOICES.no,
    )?.label;
    expect(label).not.toBe(undefined);
    expect(result.output).not.toContain(label);
  });

  /**
   * **「只写字、不选选项」是桌面上唯一能当场给出理由的按法**，这一条守的就是它。
   *
   * 它与上一条（选中了选项 → 标签不得进正文）是**一对**，两条各守 `reasonOfAnswer`
   * 里 `picked` 那道判定的一个方向：把 `picked` 恒判成真，这一条红；恒判成假，
   * 上一条红。少任何一条，那道判定都能被改成一个常量而整套用例照绿。
   *
   * 形状取自 `ComposerChoiceCard.submit`：草稿非空时递的是 `{ kind: 'text', value }`，
   * 一个 `choiceId` 都不带——**点选项与写字在那张卡上是互斥的两条路**
   * （点选项的 `onClick` 当场提交并丢弃草稿），确认卡的末句因此只指得到下一轮。
   */
  it('用户直接写的那句话原样回到模型手里，成为它改写任务说明的依据', async () => {
    const reason = '范围太大，只看 A 模块的入口就够了';
    const harness = await makeStart({
      ask: async () => ({ outcome: 'answered', value: reason }),
    });

    const result = await run(harness.start, { expert: 'scout', task: '把整个仓库读一遍' });

    expect(result.ok).toBe(false);
    expect(result.output).toContain(reason);
    expect(await harness.work.load()).toEqual([]);
  });

  /** 关掉作答卡片、或运行被中止：**不是同意**。 */
  it('用户取消作答按没同意办', async () => {
    const harness = await makeStart({ ask: async () => ({ outcome: 'cancelled' }) });

    const result = await run(harness.start, { expert: 'scout', task: '把 A 模块读一遍' });

    expect(result.code).toBe('command-failed');
    expect(await harness.work.load()).toEqual([]);
  });

  /**
   * **应答通道回了「同意」却没给选项**（界面异常、协议串台）时按没同意办——
   * 一个歧义的点头比明确的拒绝危险得多，而这里的代价只是模型多改一次任务说明。
   */
  it('答了却没给选项、也没写理由时按没同意办', async () => {
    const harness = await makeStart({ ask: async () => ({ outcome: 'answered' }) });

    const result = await run(harness.start, { expert: 'scout', task: '把 A 模块读一遍' });

    expect(result.code).toBe('command-failed');
    expect(await harness.work.load()).toEqual([]);
  });

  /**
   * **「没有应答通道」不是「被否决」**——协议 `requests.ts` 上写着同一条：
   * 把两者混同，等于让无人值守环境永远表现得像被人否决。
   *
   * 落到这里就是：命令行非交互模式（`onPrompt` 缺席，`drive.ts` 那条分支回
   * `unavailable`）下，`subagent_start` 必须与今天一字不差地照常派。
   */
  it('没有可用的应答通道时照常派：这一档确认不存在，不是被否决', async () => {
    const harness = await makeStart({ ask: async () => ({ outcome: 'unavailable' }) });

    const result = await run(harness.start, { expert: 'scout', task: '把 A 模块读一遍' });
    await harness.settleAll();

    expect(result.ok).toBe(true);
    expect(
      (await harness.work.load()).some((item) => item.parentId === SUBAGENT_CONTAINER_ID),
    ).toBe(true);
  });

  /** 不给 `ask` 的部署：一次都不问，行为与这一档落地之前一字不差。 */
  it('组合根没有传应答通道时一次都不问，照常派', async () => {
    const harness = await makeStart({});

    const result = await run(harness.start, { expert: 'scout', task: '把 A 模块读一遍' });
    await harness.settleAll();

    expect(result.ok).toBe(true);
    expect(harness.asked).toEqual([]);
    expect(
      (await harness.work.load()).some((item) => item.parentId === SUBAGENT_CONTAINER_ID),
    ).toBe(true);
  });

  /**
   * **参数都还没对就去打扰用户，是在训练他闭着眼点同意**（与 `skill_install` 同一条纪律）。
   *
   * 专家名解析不过是这条路上最常见的一种，而它注定派不出去——为它弹一次窗，
   * 用户点了同意也只会换来一句失败。
   */
  it('专家名根本不存在时，一次都不打扰用户', async () => {
    const harness = await makeStart({ ask: AGREE, resolveExpert: REAL_RESOLVER });

    const result = await run(harness.start, { expert: '侦察兵', task: '把 A 模块读一遍' });

    expect(result.ok).toBe(false);
    expect(harness.asked).toEqual([]);
    expect(await harness.work.load()).toEqual([]);
  });

  it('task 是空字符串时一次都不打扰用户', async () => {
    const harness = await makeStart({ ask: AGREE });

    const result = await run(harness.start, { expert: 'scout', task: '' });

    expect(result.ok).toBe(false);
    expect(harness.asked).toEqual([]);
  });

  /**
   * **重发那条路上也一样：参数没对之前不打扰用户。**
   *
   * 这一条守的是 `dispatchRefusal` 与 `retryProblem` 的**先后**。它此前没有任何用例——
   * 现有的两条（专家名不存在、task 空串）都在 `retryProblem` 根本不会跑的那条路上，
   * 于是把提问提到重发判定之前，整套用例照绿。
   *
   * `retry_of` 指着一个不存在的标识：这次调用注定失败，为它弹一次窗等于让用户替一个
   * 错参数点头，而他点了同意也只会换来一句「没有标识为 … 的工作项」。
   */
  it('重发指着一条不存在的记录时，一次都不打扰用户', async () => {
    const harness = await makeStart({ ask: AGREE });

    const result = await run(harness.start, {
      expert: 'scout',
      task: '把 A 模块读一遍',
      retry_of: 'no-such-item',
    });

    expect(result.ok).toBe(false);
    expect(harness.asked).toEqual([]);
    expect(await harness.work.load()).toEqual([]);
  });

  /**
   * **桌面上不加操作的一个回车，不得等于同意。**
   *
   * 桌面那张选择卡（`topos-app` 的 `ComposerChoiceCard`）高亮项初值是 `choices[0]`、
   * 卡片一出现即抢焦点、空草稿回车直接提交高亮项——**`choices[0]` 就是"随手一个回车"
   * 的落点**（那一侧由 `composer-answer.test.tsx` 的回车用例钉着）。同意排第一的话，
   * 一次肌肉记忆的回车就把子代理派出去了，而命令行上同一个回车判的是拒绝：同一道闸
   * 在两个宿主上语义相反，而相反的那一边是危险的那一边。
   *
   * 断言落在**顺序**上，不落在标签上：措辞改了不该红，顺序换回去必须红。
   */
  it('第一个选项是不同意那个——桌面上的默认项落在它身上', async () => {
    const harness = await makeStart({ ask: AGREE });

    await run(harness.start, { expert: 'scout', task: '把 A 模块读一遍' });
    await harness.settleAll();

    expect(harness.asked[0]?.choices?.[0]?.id).toBe(SUBAGENT_DISPATCH_CHOICES.no);
  });

  /**
   * **命令行上这道闸与技能安装那道闸的按法必须一致。**
   *
   * 终端的选择题渲染（`topos-cli` 的 `render/prompt.tsx`）按 `allowCustom` 分岔：
   * 不带它时选项标成 `[1]`、按下 `1` 当场选中；带它时选项标成 `[:1]`，而 `1` 会掉进
   * **自由文本**分支——于是「输入 1 回车」被判成「不同意，理由是字符串 `1`」，模型
   * 拿着一个数字去改写任务说明。而同一个终端里 `skill_install` 那道题不带它，
   * 提示是「按序号选择」：**同一件事两种按法**。
   *
   * 这条断言看着像在断言一个字段，实际断言的是那条分岔本身——`allowCustom` 是终端
   * 渲染与按键处理唯一的判据，没有第二个输入。相反的修法（让自由文本分支认纯序号）
   * 会破坏 `@topos/plugin-mcp` 的可选数值字段，那一侧由 `topos-cli` 的
   * `prompt.test.tsx` 反过来钉着。
   */
  it('这道题不收自由文本：终端上按序号就能选中，与技能安装那道闸一致', async () => {
    const harness = await makeStart({ ask: AGREE });

    await run(harness.start, { expert: 'scout', task: '把 A 模块读一遍' });
    await harness.settleAll();

    expect(harness.asked[0]?.allowCustom).toBe(undefined);
    // 前提：这道题真的有选项。没有选项时上面那条在"自由文本题"上也恒真。
    expect(harness.asked[0]?.choices).toHaveLength(2);
  });

  /**
   * **确认卡要摆得出判断依据**：这位专家是干什么的、它动不动得了文件。
   *
   * 一个内部标识（`scout`）对第一次打开这个产品的人不构成信息，而
   * 「它会不会往工作区写盘」就在同一次解析的返回值里（`ResolvedExpert.mode`）。
   *
   * 档位那一格断言的是**那张唯一档位表上的词**（`topos-app` 的 `SANDBOX_MODE_LABELS`），
   * 与 `topos-cli` 的 `automation-format.test.ts`、`plugin-automation` 的
   * `tools-receipt.test.ts` 同一条：本包依赖不到界面，几处只能靠说同一个词对齐，
   * 而"说同一个词"正是要被守住的那件事。内部取值一个字都不许出现在屏幕上。
   */
  it('问的那一句里带得出这位专家的简介与执行权限，且不抛内部取值', async () => {
    const harness = await makeStart({ ask: AGREE, resolveExpert: REAL_RESOLVER });

    await run(harness.start, { expert: 'scout', task: '把 A 模块读一遍' });
    await harness.settleAll();

    const prompt = harness.asked[0]?.prompt ?? '';
    expect(prompt).toContain(SCOUT_DESCRIPTION);
    expect(prompt).toContain('只读');
    expect(prompt).not.toContain('read-only');
  });

  /**
   * **缺席就说缺席，不替它编一个。** 专家配置可以来自插件、来自用户目录、来自将来的
   * 专家市场，因此简介与档位都可能是空的——那时屏幕上不许出现 `undefined`。
   */
  it('专家没给简介、档位也认不出来时，问出去的话里没有 undefined', async () => {
    const harness = await makeStart({ ask: AGREE });

    await run(harness.start, { expert: 'scout', task: '把 A 模块读一遍' });
    await harness.settleAll();

    expect(harness.asked[0]?.prompt ?? '').not.toContain('undefined');
  });

  /**
   * **多选形状回来时，标签仍然不是理由。**
   *
   * `InputResponder` 的返回形状里有 `choiceIds`（多选用），那时 `value` 是若干个标签
   * 拼起来的一串。本工具问出去的那道题不带 `multiple`，两端今天都产不出这个形状——
   * 所以这守的是一个**缺口**而不是活 bug：漏掉它的现象是模型读到一串按钮名，并照着
   * 它去改写任务说明。
   */
  it('应答里带的是 choiceIds 时，选项标签也不会被当成理由', async () => {
    const harness = await makeStart({
      ask: async () => ({
        outcome: 'answered',
        choiceIds: [SUBAGENT_DISPATCH_CHOICES.no],
        value: '暂不执行',
      }),
    });

    const result = await run(harness.start, { expert: 'scout', task: '把 A 模块读一遍' });

    expect(result.code).toBe('command-failed');
    const label = harness.asked[0]?.choices?.find(
      (choice) => choice.id === SUBAGENT_DISPATCH_CHOICES.no,
    )?.label;
    expect(label).not.toBe(undefined);
    expect(result.output).not.toContain(label);
    expect(await harness.work.load()).toEqual([]);
  });
});
