/**
 * **命令行这个组合根真的把提问通道递给了子代理面，且终端上那道题按得动。**
 *
 * ## 两条用例分守两头
 *
 * 本包把提问应答通道递给了子代理面（`runtime-capabilities.ts` → `pluginWiringOf`），
 * 于是 `subagent_start` 在派人之前会问用户一句。
 *
 *  - **非交互**（`topos run` 走管道）：`commands/drive.ts` 里 `onPrompt` 缺席那条分支
 *    如实回 `unavailable`——**「没有可用的应答通道」不是「用户拒绝」**（协议
 *    `requests.ts` 上的原话）。混同的后果非常具体且完全静默：脚本里、CI 里、管道对面
 *    每一次 `subagent_start` 都会以「用户没有同意」失败，而这台机器上从头到尾没有过
 *    一个用户。判据落在**工具返回值的 `isError`** 上，不落在"有没有弹过窗"——
 *    后者在这条路上恒为否。
 *  - **交互**：有人可问，那道题真的摆到终端上，用户按下的键真的变成一次拒绝。
 *
 * ## 为什么必须有交互那一条
 *
 * 非交互那一条**证不了接线存在**：把 `pluginWiringOf` 那条 `ask` 整个拆掉，
 * 「不接线」与「接了线回 `unavailable`」的结果一模一样，它照样绿。真正走通
 * 「组合根 → 工具 → 应答通道 → 按键 → 模型历史」的只有下面那条——桌面那一侧对应的是
 * `@topos/host` 的 `subagent-dispatch-confirm-wire.test.ts`，形状同源。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { SUBAGENT_DISPATCH_CHOICES } from '@topos/plugin-subagent';

import { runCli } from '@cli/cli.js';
import { createInProcessConnector } from '@cli/commands/connect.js';
import type { MountTui, MountedTui } from '@cli/commands/tui.js';
import { applyPromptKey } from '@cli/render/prompt.js';
import type { InputPromptView, PromptAnswer, PromptView } from '@cli/render/types.js';

import { callsToolTurn, fakeModel, makeHome, saysTurn } from '@cli-test/fixtures/agent-home.js';
import type { TempHome } from '@cli-test/fixtures/agent-home.js';
import { createOfficialPluginRuntimeFixture } from '../fixtures/cli-official-plugin-runtime.js';

const FIXED_TS = 1_700_000_000_000;
const SILENT = { out: () => undefined, err: () => undefined };
/** 随仓预制包 `product-strategy-team` 的一位成员：两个组合根读同一批资产，因此派得动。 */
const EXPERT = 'requirement-analyst';

const homes: TempHome[] = [];

afterEach(async () => {
  await Promise.all(homes.splice(0).map((each) => each.cleanup()));
});

/** 这一轮里 `subagent_start` 那次调用的返回值。找不到即返回 `undefined`。 */
function dispatchResultOf(
  requests: readonly { readonly messages: readonly unknown[] }[],
): { readonly isError?: boolean; readonly output?: string } | undefined {
  for (const request of requests) {
    for (const message of request.messages) {
      const parts = (message as { content?: readonly unknown[] }).content ?? [];
      for (const part of parts) {
        const one = part as { kind?: string; callId?: string; isError?: boolean; output?: string };
        if (one.kind === 'tool_result' && one.callId === 'c1') {
          return one;
        }
      }
    }
  }
  return undefined;
}

describe('命令行没有可用的应答通道时', () => {
  it('subagent_start 照常派得出去，不会被当成"用户拒绝"', async () => {
    const temp = makeHome();
    homes.push(temp);
    const model = fakeModel([
      callsToolTurn('c1', 'subagent_start', { expert: EXPERT, task: '把 A 模块读一遍' }),
      saysTurn('好'),
    ]);
    const plugins = await createOfficialPluginRuntimeFixture(['subagent', 'work']);

    try {
      await runCli(['run', '找个人去查', '--session', 'sess-dispatch'], SILENT, {
        env: temp.env(),
        now: () => FIXED_TS,
        connect: createInProcessConnector({
          modelTransport: model,
          now: () => FIXED_TS,
          pluginContributions: plugins.registry,
        }),
      });
    } finally {
      await plugins.revoke();
    }

    const settled = dispatchResultOf(model.requests);
    // 先证明那次调用真的回来过：找不到的话下面那条会对着 `undefined` 成立。
    expect(settled).not.toBe(undefined);
    expect(settled?.isError).toBe(false);
  });

  it('TOPOS_SUBAGENT=0 的同一快照同时关闭配置、工具与提示词节', async () => {
    const temp = makeHome();
    homes.push(temp);
    const model = fakeModel([saysTurn('好')]);
    const plugins = await createOfficialPluginRuntimeFixture(['subagent', 'work']);

    let code: number;
    try {
      code = await runCli(['run', '检查停用快照', '--session', 'sess-disabled'], SILENT, {
        env: { ...temp.env(), TOPOS_SUBAGENT: '0' },
        now: () => FIXED_TS,
        connect: createInProcessConnector({
          modelTransport: model,
          now: () => FIXED_TS,
          pluginContributions: plugins.registry,
        }),
      });
    } finally {
      await plugins.revoke();
    }

    expect(code).toBe(0);
    expect(model.requests).toHaveLength(1);
    expect(model.requests[0]?.tools?.map((tool) => tool.name)).not.toContain('subagent_start');
    const system = JSON.stringify(
      model.requests[0]?.messages.find((message) => message.role === 'system') ?? {},
    );
    expect(system).not.toContain('subagent_experts');
  });
});

const NO_KEY = { escape: false, return: false, backspace: false, delete: false } as const;
/** 敲下回车。用一个哨兵而不是真的空串，免得与"这一下什么都没敲"混在一起。 */
const ENTER = Symbol('enter');
type Keystroke = string | typeof ENTER;

/**
 * 照着用户真的敲的那串键走一遍面板，回**第一个**落定的答案。
 *
 * 逐键走而不是直接构造一个答案，是这条用例的全部价值所在：「输入 1 回车」到底
 * 意味着什么，由 `applyPromptKey` 与那道题自己的形状共同决定，而这正是被修的那件事。
 */
function pressKeys(prompt: PromptView, keys: readonly Keystroke[]): PromptAnswer | undefined {
  let draft = '';
  for (const key of keys) {
    const result =
      key === ENTER
        ? applyPromptKey(prompt, draft, '', { ...NO_KEY, return: true })
        : applyPromptKey(prompt, draft, key, NO_KEY);
    if (result.draft !== undefined) {
      draft = result.draft;
    }
    if (result.answer !== undefined) {
      return result.answer;
    }
  }
  return undefined;
}

interface AskedFacts {
  /** 这一轮里真的摆到终端上的那些提问。**空表即接线断了。** */
  readonly asked: readonly InputPromptView[];
  /** `subagent_start` 那次调用回给模型的东西。 */
  readonly settled: { readonly isError?: boolean; readonly output?: string } | undefined;
}

/**
 * 跑一轮**真的**：真组合根、真工具面、真应答通道、真按键映射。
 *
 * `answer` 由调用方给：只有一种作答的话，两条路里必然有一条压根没被走到。
 */
async function runInteractive(
  session: string,
  answer: (prompt: PromptView) => PromptAnswer | undefined,
): Promise<AskedFacts> {
  const temp = makeHome();
  homes.push(temp);
  const asked: InputPromptView[] = [];
  const model = fakeModel([
    callsToolTurn('c1', 'subagent_start', { expert: EXPERT, task: '把 A 模块读一遍' }),
    saysTurn('好'),
  ]);
  const plugins = await createOfficialPluginRuntimeFixture(['subagent', 'work']);
  const mount: MountTui = (options): MountedTui =>
    ({
      unmount: options.source.subscribe((event) => {
        if (event.kind !== 'prompt-opened' || event.prompt.body.kind !== 'input') {
          return;
        }
        asked.push(event.prompt.body);
        const given = answer(event.prompt);
        if (given !== undefined) {
          options.onAnswer?.(event.prompt.id, given);
        }
      }),
    }) satisfies MountedTui;

  try {
    await runCli(['run', '找个人去查', '--session', session], SILENT, {
      env: temp.env(),
      now: () => FIXED_TS,
      isTty: true,
      mount,
      connect: createInProcessConnector({
        modelTransport: model,
        now: () => FIXED_TS,
        pluginContributions: plugins.registry,
      }),
    });
  } finally {
    await plugins.revoke();
  }

  return { asked, settled: dispatchResultOf(model.requests) };
}

describe('命令行上有人可问时', () => {
  /**
   * **「输入 1 回车」必须是选中第一项，不是一条内容为 `1` 的自由文本。**
   *
   * 这道题从前带着 `allowCustom: true`，那时终端上选项标成 `[:1]`，而用户最自然的写法
   * `1` 会掉进自由文本分支：没有 `choiceId` → 判成不同意 → 字符串 `1` 被当作理由原样
   * 回给模型，模型于是照着一个数字去改写任务说明。修法是让这道题不带 `allowCustom`，
   * 与同一个终端里的安装类工具确认闸按法一致。
   *
   * 判据落在**两次运行的产物不同**上，不落在措辞上（本仓禁止断言文案）：对照那一轮
   * 递的正是旧行为的形状（自由文本 `1`）。两者若逐字相同，说明按键仍旧走的是自由文本。
   *
   * 顺带钉住"按 2 能派得出去"：只守住拒绝那一半的话，一个"两个键都判拒绝"的实现
   * 照样通过，而那时这道闸在终端上就再也点不了头了。
   */
  it('按下序号 1 即选中「暂不执行」，回给模型的不是一条内容为 1 的理由', async () => {
    // 用户真的敲的那串键：`1` 然后回车。
    const pressed = await runInteractive('sess-press-one', (prompt) =>
      pressKeys(prompt, ['1', ENTER]),
    );
    // 对照组：旧行为——同一个 `1`，走的是自由文本那条路。
    const typed = await runInteractive('sess-typed-one', () => ({
      kind: 'input',
      outcome: 'answered',
      value: '1',
      choiceId: undefined,
    }));

    // 接线还在：拆掉 `pluginWiringOf` 那条 `ask`，这里就是空表。
    expect(pressed.asked).toHaveLength(1);
    expect(pressed.settled?.isError).toBe(true);
    expect(pressed.settled?.output).not.toBe(typed.settled?.output);

    const body = pressed.asked[0];
    expect(body?.allowCustom).toBe(false);
    expect(applyPromptKey({ id: 'x', body: body! }, '', '2', NO_KEY).answer).toMatchObject({
      choiceId: SUBAGENT_DISPATCH_CHOICES.yes,
    });
  });
});
