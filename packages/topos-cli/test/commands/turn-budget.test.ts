/**
 * 轮数预算的**宿主缺省**。
 *
 * `@topos/core` 的 `DEFAULT_MAX_TURNS` 是 20，那是**库的**保守缺省，它不该被改——
 * 任何嵌入方都继承它。但 20 步（一步 = 一次模型请求加上它发起的工具调用）
 * 跑不完一件真活：读几个文件、拆几个条目、派一个派生运行再收回结论，
 * 二十步就撞上限了，而运行以「达到最大轮数」终止，未完成的工作停在原地。
 * 「这次部署愿意烧多少轮」是部署决定，与沙箱模式、`fillUsage` 同一条规矩：
 * 库不替部署方选，命令行**就是**那个部署方。
 *
 * 断言不数常量，数**行为**：让模型连着跑二十多步都还在调工具，看它是被截断
 * （码 3、伪成功）还是正常收场。缺省若被改回 20，第一条当场红。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { runCli } from '@/cli.js';
import { createInProcessConnector } from '@/commands/connect.js';
import { EXIT_CODES } from '@/exit-codes.js';

import { callsToolTurn, fakeModel, makeHome, saysTurn } from '../fixtures/agent-home.js';
import type { FakeModel, ModelTurn, TempHome } from '../fixtures/agent-home.js';

const FIXED_TS = 1_700_000_000_000;
const SILENT = { out: () => undefined, err: () => undefined };
const homes: TempHome[] = [];

function home(): TempHome {
  const made = makeHome();
  homes.push(made);
  return made;
}

afterEach(async () => {
  await Promise.all(homes.splice(0).map((each) => each.cleanup()));
});

/**
 * 连着调 `count` 次工具再收口。
 *
 * 用 `Glob` 是刻意的：平台自带、查不到也是**成功**，于是不会先撞上失败预算
 * （`DEFAULT_MAX_TOOL_FAILURES` 是 12，用会失败的工具就测不到轮数了）。
 */
function busyModel(count: number): FakeModel {
  const turns: ModelTurn[] = [];
  for (let index = 0; index < count; index += 1) {
    turns.push(callsToolTurn(`c${String(index)}`, 'Glob', { pattern: '*.nothing-here' }));
  }
  turns.push(saysTurn('做完了'));
  return fakeModel(turns);
}

async function runBusy(
  temp: TempHome,
  count: number,
  extra: readonly string[] = [],
): Promise<{ code: number; model: FakeModel }> {
  const model = busyModel(count);
  const code = await runCli(
    ['run', '干点活', '--session', `s-${String(count)}`, ...extra],
    SILENT,
    {
      env: temp.env(),
      now: () => FIXED_TS,
      connect: createInProcessConnector({ modelTransport: model, now: () => FIXED_TS }),
    },
  );
  return { code, model };
}

describe('缺省轮数预算够跑一件真活', () => {
  it('连着二十五步都还在干活时不被截断', async () => {
    const temp = home();

    const { code, model } = await runBusy(temp, 25);

    // 缺省若是库里那个 20，这里会是码 3（达到最大轮数，伪成功），
    // 而模型的最后一句话根本没机会说出来。
    expect(code).toBe(EXIT_CODES.OK);
    expect(model.requests.length).toBe(26);
  });
});

describe('`--max-turns` 仍然压得住它', () => {
  it('显式给了就按给的算，且到点是码 3 而不是码 0', async () => {
    const temp = home();

    const { code, model } = await runBusy(temp, 25, ['--max-turns', '3']);

    expect(model.requests.length).toBe(3);
    // **码 3 不是码 0**：脚本要能据它判出"没做完"，这条是协议把 max_turns
    // 从 ok 里拆出来的全部理由。
    expect(code).toBe(EXIT_CODES.MAX_TURNS);
  });
});
