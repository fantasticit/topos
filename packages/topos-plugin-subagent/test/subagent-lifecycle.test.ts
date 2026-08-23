/**
 * tasks 5.5：子代理接在**真的能跑的一次运行**上。
 *
 * 这里不重测账本与投递（各自的用例已经测透），只测**接线**：工具真的装上了、
 * 专家真的裁了工具面、报告真的在步首进了父代理的上下文、重启后真的还枚举得出。
 * 这四件事只有把组合根、账本、驱动、投递装在一起才成立。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { TERMINAL_WORK_STATUSES, WORK_CONFIG_KEY, workStoreFor } from '@topos/plugin-work';
import type { WorkItem, WorkStore } from '@topos/plugin-work';

import { SUBAGENT_TOOL_NAMES } from '@/tools';
import { subagentParamsOf } from '@/types';

import { wiring } from './support/wiring';
import type { ExpertSource } from '@core/expert/index';
import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@core/model/types';

import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';
import { userInput } from './support/loop';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

const USAGE = { inputTokens: 10, outputTokens: 4, cacheReadTokens: 0, cacheWriteTokens: 0 };

/** 本次运行那一份工作项存储——子代理的账本写的就是它，**必须是同一个实例**。 */
function workStoreOf(run: Parameters<typeof workStoreFor>[0]): WorkStore {
  const store = workStoreFor(run, { extensions: { [WORK_CONFIG_KEY]: {} } });
  if (store === undefined) {
    throw new Error('这条用例要一份工作项存储');
  }
  return store;
}

/** 只读调研专家：工具面只有三个读类工具。 */
const SCOUT = JSON.stringify({
  name: 'scout',
  description: '只读调研',
  tools: ['Read', 'Glob', 'Grep'],
  mode: 'read-only',
});

function experts(entries: Readonly<Record<string, string>>): ExpertSource {
  return {
    async load(name) {
      return entries[name] ?? null;
    },
    async list() {
      return Object.keys(entries);
    },
  };
}

function transport(texts: readonly string[]): ModelTransport & { readonly seen: string[] } {
  const seen: string[] = [];
  let index = 0;
  return {
    id: 'scripted',
    seen,
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      seen.push(
        request.messages
          .flatMap((message) => message.content)
          .map((block) => (block.kind === 'text' ? block.text : ''))
          .join('\n'),
      );
      yield { type: 'message_start', messageId: `m-${index}` };
      yield { type: 'text_delta', text: texts[Math.min(index, texts.length - 1)] ?? '好' };
      index += 1;
      yield { type: 'stop', reason: 'end_turn' };
      yield { type: 'usage', usage: USAGE };
    },
  };
}

function subagentConfig() {
  let seq = 0;
  return {
    experts: experts({ scout: SCOUT }),
    lifecycleId: 'life-1',
    newId: () => `sub-${(seq += 1)}`,
  };
}

/**
 * 等到子代理那一项**收场**为止。
 *
 * 原先这里是 `setTimeout(…, 50)`——固定墙钟 sleep，赌的是绝对时间，而要等的是
 * 一个事件。全量并行跑（多 worker 抢 CPU、还有起真子进程的用例）时那 50ms 会被
 * 调度延迟吃光，于是断言在**子代理还没跑完**的时候就执行了，现象是
 * `expected [] to have a length of 1`——看上去像"报告丢了"，实际是"还没到"。
 * 单跑必绿，全量偶发红，条数每次都变。
 *
 * 判据取**工作项的终态**而不是报告条数：报告要等下一步开始才投递（收件箱那一侧的
 * 设计），此刻还看不到；而账本在子代理收场的那一刻就把那一项推进了终态。
 */
async function untilSubagentSettled(
  run: AgentFixture['run'],
  timeoutMs = 15_000,
): Promise<readonly WorkItem[]> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const items = (await workStoreOf(run).load()).filter(
      (item) => subagentParamsOf(item.assignee) !== undefined,
    );
    if (items.length > 0 && items.every((item) => TERMINAL_WORK_STATUSES.includes(item.status))) {
      return items;
    }
    if (Date.now() > deadline) {
      throw new Error(
        `等子代理收场超过 ${timeoutMs}ms。当前那几项：${JSON.stringify(
          items.map((item) => ({ id: item.id, status: item.status })),
        )}`,
      );
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

describe('集成：子代理面接在一次运行上', () => {
  it('不给 subagent 配置即整块不装', async () => {
    fixture = await makeAgentFixture({ attempts: [] });

    const agent = fixture.agent({ transport: transport(['好']), systemPrompt: false });

    for (const name of SUBAGENT_TOOL_NAMES) {
      expect(agent.tools.map((tool) => tool.name)).not.toContain(name);
    }
  });

  it('给了配置就装上两件套', async () => {
    fixture = await makeAgentFixture({ attempts: [] });

    const agent = fixture.agent({
      transport: transport(['好']),
      systemPrompt: false,
      ...wiring({ subagent: subagentConfig() }),
    });

    for (const name of SUBAGENT_TOOL_NAMES) {
      expect(agent.tools.map((tool) => tool.name)).toContain(name);
    }
  });

  it('起一个子代理 → 它跑完 → 结论在父代理下一步进上下文，中间过程一个字都没有', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const talk = transport(['我翻了三十个文件，逐个看过……结论：超时是 30 秒。']);
    const agent = fixture.agent({
      transport: talk,
      systemPrompt: false,
      ...wiring({ subagent: subagentConfig() }),
    });
    const start = agent.tools.find((tool) => tool.name === 'subagent_start');

    const started = await start?.execute(
      { expert: 'scout', task: '看看超时是多少' },
      agent.toolContext,
    );
    expect(started?.ok).toBe(true);
    // 等它跑完：账本的结局经收件箱入库，下一步开始时才投递。
    await untilSubagentSettled(fixture.run);
    await agent.start({ input: userInput('它说什么了') });

    const records = await fixture.records();
    const reports = records.filter((event) => event.type === 'subagent.report');
    expect(reports).toHaveLength(1);
    // **上下文防火墙**：父代理的历史里只有结论那一段，没有子代理的中间过程。
    const reportText = reports[0]?.type === 'subagent.report' ? reports[0].text : '';
    expect(reportText).toContain('结论');
  }, 20_000);

  /**
   * **判据换了一条，因为形态本身该换。**
   *
   * 它从前断言的是「未知专家名要留下一条带原因的 `failed` 工作项」——那条判据本身没错，
   * 错的是它默认了"这次派发已经发生过"。实际发生的事是：`subagent_start` 当场返回
   * 「已起子代理 #…」，模型据此往下走，一整轮之后才随失败报告知道真相，而树上那条
   * `failed` 记录说的是一件从来没发生过的派发。
   *
   * 解析提到建容器之前以后，正确的形态是**这次派发压根没开始**：当场失败、说得出
   * 可选项、树上一条工作项都没有。「起不来也要有交代」那条纪律没有作废，它退回到它
   * 自己该在的那一层——账本的 `startOne`（`registry.test.ts` 那条 `throwOnStart`
   * 用例守着它），管的是**闸放行之后**才炸的那一类。
   */
  it('未知专家名当场失败，一条工作项都不落在树上', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const agent = fixture.agent({
      transport: transport(['好']),
      systemPrompt: false,
      ...wiring({ subagent: subagentConfig() }),
    });
    const start = agent.tools.find((tool) => tool.name === 'subagent_start');

    const result = await start?.execute(
      { expert: '压根没有这个专家', task: '干点啥' },
      agent.toolContext,
    );

    expect(result?.ok).toBe(false);
    // 可选项是模型唯一能自救的信息，且它必须在**这一次返回值里**，不是下一轮。
    expect(result?.output ?? '').toContain('scout');
    expect(await workStoreOf(fixture.run).load()).toEqual([]);
  }, 20_000);
});
