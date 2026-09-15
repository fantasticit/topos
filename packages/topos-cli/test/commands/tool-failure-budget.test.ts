/**
 * 失败预算的**宿主缺省**。
 *
 * `@topos/core` 的 `DEFAULT_MAX_TOOL_FAILURES` 是 12，那是**库的**保守缺省，不该改——
 * 与轮数那一格逐字同一条理由。但这个宿主此前只调了轮数没调它，后果是：
 * **一次 3000 轮的运行里只允许 12 次执行失败**，相当于要求模型 99.6% 的命令一次就对。
 * 编译报错、测试没过、路径试错、依赖装一半都记在这 12 次里，而它每一步都在正常探索。
 *
 * 断言不数常量，数**行为**：让模型连着失败十五次（超过库的 12），看这次运行是被判
 * 「失败预算耗尽」还是照常跑到它自己说完话。缺省若被改回库那个 12，第一条当场红。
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
 * 连着失败 `count` 次再收口。
 *
 * 读一个不存在的文件回 `read-failed`，那正是「命令真跑了但失败」那一档——
 * 与编译报错、测试没过同档计费，也就是这条预算真正收的那一类。
 */
function failingModel(count: number): FakeModel {
  const turns: ModelTurn[] = [];
  for (let index = 0; index < count; index += 1) {
    turns.push(
      callsToolTurn(`c${String(index)}`, 'Read', { path: `没有这个文件-${String(index)}` }),
    );
  }
  turns.push(saysTurn('查清楚了：那些文件都不存在。'));
  return fakeModel(turns);
}

async function runFailing(
  temp: TempHome,
  count: number,
): Promise<{ code: number; model: FakeModel }> {
  const model = failingModel(count);
  const code = await runCli(['run', '读几个文件', '--session', `s-fail-${String(count)}`], SILENT, {
    env: temp.env(),
    now: () => FIXED_TS,
    connect: createInProcessConnector({ modelTransport: model, now: () => FIXED_TS }),
  });
  return { code, model };
}

describe('缺省失败预算容得下正常的探索', () => {
  /*
   * **十五次**：刚好越过库那个 12，又远低于本宿主装配的量级。
   *
   * 这个数字选在两者之间才有区分力——低于 12 的话，改不改装配都绿。
   */
  it('连着失败十五次仍不被掐断，模型说得完最后那句话', async () => {
    const temp = home();

    const { code, model } = await runFailing(temp, 15);

    // 缺省若退回库里那个 12，这里会以「失败预算耗尽」收场，而最后那句结论说不出来。
    expect(code).toBe(EXIT_CODES.OK);
    expect(model.requests.length).toBe(16);
  });
});
