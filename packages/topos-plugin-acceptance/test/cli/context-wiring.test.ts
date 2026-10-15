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
 * 窗口未知时的保守假定与来源声明归 Context owner；CLI 只递本轮模型快照与禁止自动
 * 改写历史的通用策略。这样两个组合根不再各自复制一套 Context 领域算法。
 *
 * ## 判据是结构化的码，不是文案
 *
 * 非交互模式下每条提醒会连它的 `code` 一起打印（`plain.ts` 的 `withDetail`）。
 * 断言落在 owner 那条提醒的码（`CONTEXT_PRESSURE_CODE`）上：文案改一次就得改一次用例，而"用户到底
 * 有没有被提醒"这件事不许改。
 */
import fs from 'node:fs';
import path from 'node:path';

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { runCli } from '@cli/cli.js';
import { ENV_KEYS } from '@cli/commands/config.js';
import { createInProcessConnector } from '@cli/commands/connect.js';
import {
  ASSUMED_CONTEXT_WINDOW,
  CONTEXT_LIMIT_ASSUMED_CODE,
  CONTEXT_PRESSURE_CODE,
} from '@topos/plugin-context';

import { fakeModel, makeHome, saysTurn } from '@cli-test/fixtures/agent-home.js';
import type { TempHome } from '@cli-test/fixtures/agent-home.js';
import {
  createOfficialPluginRuntimeFixture,
  type OfficialPluginRuntimeFixture,
} from '../fixtures/cli-official-plugin-runtime.js';

const FIXED_TS = 1_700_000_000_000;
/** owner 那条通用提示的码（命令行按 `notice` 的既有规矩打印它），也是本文件唯一的判据。 */
const PRESSURE_CODE = CONTEXT_PRESSURE_CODE;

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
async function runOnce(
  extra: Readonly<Record<string, string>>,
  prompt = '把这段话读一遍',
  seed?: (home: string) => void,
): Promise<readonly string[]> {
  const temp = makeHome();
  homes.push(temp);
  seed?.(temp.home);
  const lines: string[] = [];
  const model = fakeModel([saysTurn('好')]);
  const code = await runCli(
    ['run', prompt, '--session', 'sess-ctx'],
    { out: (text: string) => lines.push(text), err: (text: string) => lines.push(text) },
    {
      env: temp.env(extra),
      now: () => FIXED_TS,
      connect: createInProcessConnector({
        modelTransport: model,
        now: () => FIXED_TS,
        pluginContributions: plugins.registry,
      }),
    },
  );
  expect(code).toBe(0);
  expect(model.requests.length).toBeGreaterThan(0);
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

  it('窗口只存在于共用模型档案时，仍从 loadSettings 的同一快照进入本轮插件上下文', async () => {
    const lines = await runOnce({}, '把这段话读一遍', (home) => {
      fs.writeFileSync(
        path.join(home, 'config.json'),
        JSON.stringify({
          version: 1,
          models: {
            currentId: 'p1',
            profiles: [
              {
                id: 'p1',
                displayName: '测试档案',
                baseUrl: 'http://127.0.0.1:9',
                model: 'test-model',
                contextWindow: 2_000,
              },
            ],
            secrets: { p1: 'test-key' },
          },
          workspaces: [],
        }),
      );
    });

    expect(pressureLines(lines)).toHaveLength(1);
  });

  it('没配窗口且离假定上限还远时保持安静', async () => {
    const lines = await runOnce({});

    expect(pressureLines(lines)).toEqual([]);
  });

  it('没配窗口但逼近保守假定值时提醒，并声明这个上限不是模型档案事实', async () => {
    const prompt = '一'.repeat(Math.ceil((ASSUMED_CONTEXT_WINDOW * 0.9) / 1.5));
    const lines = await runOnce({}, prompt);

    expect(pressureLines(lines)).toHaveLength(1);
    expect(lines.filter((line) => line.includes(CONTEXT_LIMIT_ASSUMED_CODE))).toHaveLength(1);
    expect(lines.some((line) => line.includes('topos.context.auto-compact'))).toBe(false);
  });
});
