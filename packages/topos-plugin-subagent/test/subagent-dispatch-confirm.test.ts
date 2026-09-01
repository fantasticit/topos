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

const CTX = {} as ToolContext;

/** 本组用例不测专家解析（那是 `subagent-unknown-expert.test.ts` 的活）：一律放行。 */
const ANY_EXPERT = async (): Promise<ResolvedExpert> => ({}) as ResolvedExpert;

const SCOUT = JSON.stringify({
  name: 'scout',
  description: '大范围检索，读完给一份结论。',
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
  readonly settleAll: () => void;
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
    settleAll: () => {
      for (const stop of stoppers.splice(0)) {
        stop();
      }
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
  it('用户同意之后照常派：树上落下容器项与那一条子代理记录', async () => {
    const harness = await makeStart({ ask: AGREE });

    const result = await run(harness.start, { expert: 'scout', task: '把 A 模块读一遍' });
    harness.settleAll();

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
    harness.settleAll();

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
    harness.settleAll();

    expect(result.ok).toBe(true);
    expect(
      (await harness.work.load()).some((item) => item.parentId === SUBAGENT_CONTAINER_ID),
    ).toBe(true);
  });

  /** 不给 `ask` 的部署：一次都不问，行为与这一档落地之前一字不差。 */
  it('组合根没有传应答通道时一次都不问，照常派', async () => {
    const harness = await makeStart({});

    const result = await run(harness.start, { expert: 'scout', task: '把 A 模块读一遍' });
    harness.settleAll();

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
});
