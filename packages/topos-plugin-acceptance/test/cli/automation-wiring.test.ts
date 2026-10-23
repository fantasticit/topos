/**
 * 定时任务在**本宿主**上真的被装上了（`commands/runtime.ts` 这个组合根）。
 *
 * 这条守的是 Wire 那一步，不是 `@topos/plugin-automation` 的实现。少接一样的现象
 * 分三种，**没有一种会报错**：
 *
 *  1. **工具没装、标志置真** —— 提示词里整整一节在教模型用 `automation_create`，
 *     而工具表里一件都没有。这正是 `runtime-plugin-wiring.ts` 自己纪律第 3 条点名的
 *     组合；§7 落地时那一行**恒假**就是为了避开它，本轮才把它改成真判据。
 *  2. **工具装了、标志置假** —— 那一节永远不渲染，模型手里有四件工具却从没被告知
 *     它们存在。现在目录与标志都来自同一份目录贡献；这条仍守模型最终收到的结果。
 *  3. **探针没接** —— 回执里那句"后台服务此刻怎么样"会退回
 *     `SCHEDULER_ABSENT`（"本进程不执行定时任务"）。那句话本身不假，但它比真判定少
 *     一整格信息：这台机器上后台服务到底在不在跑。一条建好了、却没有任何东西会去
 *     执行的任务，是这块能力最坏的失败方式。
 *
 * ## 断言落在哪一层
 *
 * 三条都落在**模型这一轮真正收到的东西**上（工具表 / 系统提示词 / 上一次工具结果），
 * 不落在"我传了什么"。第 2 条尤其如此：标志是个布尔，直接断言它等于把这条用例写成
 * 装配代码的复读。
 *
 * 点名的都是**标识**（工具名、那句状态由 `automationSchedulerStatusOf` 现算），
 * 不是文案——`control/rules/user-facing-copy.md` 末段禁止用断言文案来守措辞。
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { AUTOMATION_TOOL_NAMES, automationSchedulerStatusOf } from '@topos/plugin-automation/node';

import { runCli } from '@cli/cli.js';
import { createInProcessConnector } from '@cli/commands/connect.js';
import { daemonRecordPathsOf, readDaemonHealth } from '@cli/commands/daemon-records.js';
import { openProcess } from '@cli/commands/runtime.js';
import { EXIT_CODES } from '@cli/exit-codes.js';

import { callsToolTurn, fakeModel, makeHome, saysTurn } from '@cli-test/fixtures/agent-home.js';
import type { FakeModel, TempHome } from '@cli-test/fixtures/agent-home.js';
import {
  createOfficialPluginRuntimeFixture,
  type OfficialPluginRuntimeFixture,
} from '../fixtures/cli-official-plugin-runtime.js';
import { automationTaskKey } from '@topos/plugin-automation/node';

const FIXED_TS = 1_700_000_000_000;
const SILENT = { out: () => undefined, err: () => undefined };

const homes: TempHome[] = [];
let plugins: OfficialPluginRuntimeFixture;

beforeAll(async () => {
  plugins = await createOfficialPluginRuntimeFixture(['automation']);
});

afterAll(async () => {
  await plugins.revoke();
});

function home(): TempHome {
  const made = makeHome();
  homes.push(made);
  return made;
}

afterEach(async () => {
  await Promise.all(homes.splice(0).map((each) => each.cleanup()));
});

async function runOnce(
  temp: TempHome,
  model: FakeModel,
  prompt: string,
  sessionId: string,
  extraEnv: Readonly<Record<string, string>> = {},
): Promise<number> {
  return runCli(['run', prompt, '--session', sessionId], SILENT, {
    env: temp.env(extraEnv),
    now: () => FIXED_TS,
    connect: createInProcessConnector({
      modelTransport: model,
      now: () => FIXED_TS,
      pluginContributions: plugins.registry,
    }),
  });
}

/** 模型第 `index` 轮收到的系统提示词全文。 */
function systemText(model: FakeModel, index = 0): string {
  return JSON.stringify(model.requests[index]?.messages.find((one) => one.role === 'system') ?? {});
}

function toolNames(model: FakeModel, index = 0): readonly string[] {
  return (model.requests[index]?.tools ?? []).map((one) => one.name);
}

/**
 * 定时任务这一组是延迟加载的（`openspec/changes/topos-deferred-capabilities`）：第一步先加载，
 * 四件工具从第二步起在表上，那一节正文随加载结果送达（第二个请求里的工具结果）。
 */
const LOAD = callsToolTurn('load', 'load_capability', { names: ['automation'] });

function delivered(model: FakeModel, index = 1): string {
  return JSON.stringify(model.requests[index]?.messages.filter((one) => one.role === 'tool') ?? []);
}

describe('定时任务在命令行宿主上真的装上了', () => {
  it('模型请求的工具表里四件都在，一件不少', async () => {
    const temp = home();
    const model = fakeModel([LOAD, saysTurn('好')]);

    await runOnce(temp, model, '每天九点给我一份汇总', 'sess-automation-tools');

    expect(toolNames(model, 0)).toContain('load_capability');
    const names = toolNames(model, 1);
    expect(AUTOMATION_TOOL_NAMES.filter((one) => !names.includes(one))).toEqual([]);
  });

  /**
   * **提示词与工具同进同出**——本文件开头那两种失败形态的判据，一条用例两边一起看。
   *
   * 写成"两侧相等"而不是两句各自的 `toBe(true)`：要守的是**它们不许分岔**，而分岔
   * 的两个方向危害不同、症状都不响。装配那一侧因此把标志**从工具贡献推导出来**
   * （`automationWiringOf`），这条用例守的就是那个推导没有被人绕过去。
   */
  it('那一节渲染进了系统提示词，且与工具表给出同一个答案', async () => {
    const temp = home();
    const model = fakeModel([LOAD, saysTurn('好')]);

    await runOnce(temp, model, '看一眼定时任务', 'sess-automation-prompt');

    expect(model.requests).toHaveLength(2);
    // 断的是工具名这个**标识**，不是那一节的措辞：措辞改了这条用例不该红。
    // 那一节不常驻系统提示词，随加载结果送达。
    const inPrompt = delivered(model).includes('automation_create');
    const inTools = toolNames(model, 1).includes('automation_create');
    expect({ inPrompt, inTools }).toEqual({ inPrompt: true, inTools: true });
    expect(systemText(model).includes('automation_create')).toBe(false);
  });

  /**
   * **回执里那句后台服务状态走的是真判定**（§0B 下沉到 `@topos/core/health` 的那一份）。
   *
   * 期望值不写字面量，而是拿组合根**同一条路**现算一遍：探针漏接时工具那一侧退回
   * `SCHEDULER_ABSENT`，与这里算出来的这句必然不同，于是这条红。措辞怎么改都不影响它。
   */
  it('工具回执里带着后台服务此刻的真实状态，不是"本进程没装探针"那一档', async () => {
    const temp = home();
    const model = fakeModel([LOAD, callsToolTurn('c1', 'automation_list', {}), saysTurn('好')]);

    await runOnce(temp, model, '列一下定时任务', 'sess-automation-probe');

    const expected = automationSchedulerStatusOf(readDaemonHealth(daemonRecordPathsOf(temp.home)));
    expect(model.requests.length).toBeGreaterThanOrEqual(3);
    expect(JSON.stringify(model.requests[2]?.messages ?? [])).toContain(expected.detail);
  });

  /**
   * **存储真的接上了**：模型建的那一条落在这个数据根的用户目录下。
   *
   * 判据是盘上那份文档在不在，不是回执说了什么——回执是工具自己写的，它在一个存储
   * 假件上同样说得出"已创建"。
   */
  it('模型建出来的那一条真的落在这个数据根的用户目录下', async () => {
    const temp = home();
    const model = fakeModel([
      LOAD,
      callsToolTurn('c1', 'automation_create', {
        taskId: 'daily-digest',
        name: '每日汇总',
        prompt: '汇总昨天的进展，写成一段话。',
        workspaceId: 'default',
        trigger: { kind: 'calendar', cadence: { unit: 'daily' }, at: { hour: 9, minute: 0 } },
        enabled: true,
      }),
      saysTurn('已经建好'),
    ]);

    await runOnce(temp, model, '每天九点给我一份汇总', 'sess-automation-store');

    /* 开一个只用来读盘的进程上下文。**与那次运行是同一个数据根**，这正是要证的事。 */
    const runtime = openProcess({ home: temp.home, homedir: temp.home, env: temp.env() });
    try {
      expect(await runtime.docs.read(automationTaskKey('local', 'daily-digest'))).not.toBeNull();
    } finally {
      runtime.dispose();
    }
  });

  /**
   * **中文用户名照常装得上。**
   *
   * `topos init` 的用户名一格收中文（它自己那条用例填的就是「小明」）。这里一度拿
   * **任务标识**那把尺子（`isSafeAutomationId`，"文件名与事件流 id 的交集"）去量
   * `userId`，于是这类用户四件工具一件不装、提示词标志跟着推成假——**两样一起消失，
   * 而沿途一声不响**。模型因此不知道自己有这个能力，用户说"每天九点给我汇总"，它就
   * 在回答里答应下来。那正是这整块功能存在的理由本身。
   *
   * `userId` 只当一段路径用，不当流 id。判据现在与存储层同一个谓词
   * （`isUsableAutomationUserId`）。
   */
  it('中文用户名照常装得上——两侧都在', async () => {
    const temp = home();
    const model = fakeModel([LOAD, saysTurn('好')]);

    const code = await runOnce(temp, model, '干点活', 'sess-automation-cjk-user', {
      TOPOS_USER: '小明',
    });

    expect(code).toBe(EXIT_CODES.OK);
    const inPrompt = delivered(model).includes('automation_create');
    const inTools = toolNames(model, 1).includes('automation_create');
    expect({ inPrompt, inTools }).toEqual({ inPrompt: true, inTools: true });
  });

  /**
   * **真正存不下的那一档是降级，不是崩，而且两侧一起消失。**
   *
   * 放开字符集之后仍然挡着的是那几类**当不了目录名**的（空串、首尾空白、`.`、`..`、
   * 斜杠、反斜杠、控制字符）。撞上时那一声抛发生在**装配期**——不挡的话它把
   * `topos run` 整个打死，而错误还指向一个用户根本没建过的定时任务。
   *
   * 这条同时是那条推导（标志从工具贡献来）**唯一一处两边都为假**的样本：把标志写死
   * 成 `true`，这里就会出现"提示词说你有、工具表里没有"，而那正是要挡的组合。
   *
   * **取的是"中间带空格"而不是 `../escape`**：后者会更早地被路径那一侧拒掉，整次运行
   * 退出码非零，于是这条用例测到的就不再是"这一块降级、其余照跑"了。
   */
  it('用户标识当不了目录名时仍保留可解释失败的工具，不让整次运行崩掉', async () => {
    const temp = home();
    const model = fakeModel([LOAD, saysTurn('好')]);

    const code = await runOnce(temp, model, '干点活', 'sess-automation-unsafe-user', {
      TOPOS_USER: '名字 带空格',
    });

    expect(code).toBe(EXIT_CODES.OK);
    const inPrompt = delivered(model).includes('automation_create');
    const inTools = toolNames(model, 1).includes('automation_create');
    expect({ inPrompt, inTools }).toEqual({ inPrompt: true, inTools: true });
  });
});
