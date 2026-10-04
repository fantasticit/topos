/**
 * **配了上下文窗口的命令行运行，真的有上下文管理。**
 *
 * ## 这条以前是整块断的，且断法是"配了也没用"
 *
 * `runtime.ts` 的装配里从来没有 `CONTEXT_CONFIG_KEY`，于是插件那一侧的
 * `contextConfigOf` 恒为 `undefined`，两条策略一条都不装。用户把
 * `TOPOS_MODEL_CONTEXT_WINDOW` 填得明明白白，得到的仍然是零——那个数只喂状态栏
 * 与 `/context` 的显示。这比"默认不装"坏一格：默认不装至少是一致的，而"配了也
 * 没用"是把一个配置项变成摆设，且没有任何一处说得出来。
 *
 * ## 保留下来的那条裁决：**本包仍然不猜**
 *
 * 桌面那侧在窗口未知时取一个保守假定值（`ASSUMED_CONTEXT_WINDOW`）；命令行**不跟**。
 * 两个组合根的装配本来就不必相同，而这里的差别有它自己的理由：命令行对"没配窗口"
 * 早就有一种**用户看得见**的降级形态——状态栏与 `/context` 不显示百分比（README 里
 * 那句"不配就不显示百分比"）。桌面那侧当初必须假定，正是因为它的降级**看不见**。
 * 于是本包的规矩仍是那一句：**给一个猜出来的数比不给更危险**，而"配了也没用"是另
 * 一回事，本文件治的是后者。
 *
 * ## 判据是结构化的码，不是文案
 *
 * 非交互模式下每条提醒会连它的 `code` 一起打印（`plain.ts` 的 `withDetail`）。
 * 断言落在 `context.pressure` 这个码上：文案改一次就得改一次用例，而"用户到底
 * 有没有被提醒"这件事不许改。
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { runCli } from '@cli/cli.js';
import { ENV_KEYS } from '@cli/commands/config.js';
import { createInProcessConnector } from '@cli/commands/connect.js';

import { fakeModel, makeHome, saysTurn } from '@cli-test/fixtures/agent-home.js';
import type { TempHome } from '@cli-test/fixtures/agent-home.js';
import {
  createOfficialPluginRuntimeFixture,
  type OfficialPluginRuntimeFixture,
} from '../fixtures/cli-official-plugin-runtime.js';

const FIXED_TS = 1_700_000_000_000;
/** 视图事件里那个结构化的码（`view/translate.ts` 给的），也是本文件唯一的判据。 */
const PRESSURE_CODE = 'context.pressure';

const homes: TempHome[] = [];
let plugins: OfficialPluginRuntimeFixture;

beforeAll(async () => {
  plugins = await createOfficialPluginRuntimeFixture(['work', 'context']);
});

afterAll(async () => {
  await plugins.revoke();
});

afterEach(async () => {
  await Promise.all(homes.splice(0).map((each) => each.cleanup()));
});

/**
 * 跑一次真的 `topos run`，返回打印出来的每一行。
 *
 * 只替换模型传输层——工作区、会话日志、提示词装配、插件装配一律用真的。
 * 这条用例的全部价值就在"插件真的被装上了"，而装配错误只在真装配上显形。
 */
async function runOnce(extra: Readonly<Record<string, string>>): Promise<readonly string[]> {
  const temp = makeHome();
  homes.push(temp);
  const lines: string[] = [];
  await runCli(
    ['run', '把这段话读一遍', '--session', 'sess-ctx'],
    { out: (text: string) => lines.push(text), err: (text: string) => lines.push(text) },
    {
      env: temp.env(extra),
      now: () => FIXED_TS,
      connect: createInProcessConnector({
        modelTransport: fakeModel([saysTurn('好')]),
        now: () => FIXED_TS,
        pluginContributions: plugins.registry,
      }),
    },
  );
  return lines;
}

function pressureLines(lines: readonly string[]): readonly string[] {
  return lines.filter((line) => line.includes(PRESSURE_CODE));
}

describe('命令行：配了上下文窗口就真的有上下文管理', () => {
  it('窗口配得比这次请求还小时，用户被提醒了', async () => {
    // 2000 token 的窗口装不下任何一次真实请求（光系统提示词就不止），
    // 因此这一次必然越阈——问的是"提醒到没到用户面前"，不是阈值算得准不准。
    const lines = await runOnce({ [ENV_KEYS.contextWindow]: '2000' });

    expect(pressureLines(lines)).toHaveLength(1);
  });

  it('窗口配得足够大就不吭声——那个数是真的在被用，不是装上就喊', async () => {
    /*
     * 这一条守的是"配置项没有被架空"的另一半。少了它，一个把上限写死成常数、
     * 或者干脆不读配置的实现照样能让上一条绿。
     */
    const lines = await runOnce({ [ENV_KEYS.contextWindow]: '100000000' });

    expect(pressureLines(lines)).toEqual([]);
  });

  it('没配窗口就整块不装——本包不替用户猜一个上限', async () => {
    // **这不是缺陷，是本包保留下来的那条裁决**：猜出来的上限会在换模型时静默过期，
    // 而命令行对"没配"早有看得见的降级（不显示百分比）。
    const lines = await runOnce({});

    expect(pressureLines(lines)).toEqual([]);
  });
});
