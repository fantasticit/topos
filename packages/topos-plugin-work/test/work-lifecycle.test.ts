/**
 * tasks 7.2 / 7.3：工作项接在**真的能跑的一次运行**上。
 *
 * 这里不测树的不变量（`test/work/tree.test.ts` 91 个用例已经测透），只测**接线**：
 * 工具真的装上了、视图真的每步注入。这两件事只有把组合根、循环、存储装在一起
 * 才成立，任何一层的替身都会让结论失效。
 *
 * **第三件事「压缩够不着工作项状态」搬去了 `@topos/plugin-context`**
 * （`test/work-across-compaction.test.ts`）。上下文管理外置之后 `AgentConfig` 上不再有
 * `context` 字段，那个 describe 留在这里触发不了任何压缩——断言 `compaction.summary`
 * 存在的那一行会永远红，而它要守的性质半点没变。它的两端本来就分属两个包
 * （工作项在这边，压缩在那边），住在拥有压缩那一端才测得全。
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@core/model/types';
import { registerModelVisibleEvent } from '@core/session/model-visible';

import {
  WORK_CONFIG_KEY,
  WORK_TOOL_NAMES,
  workInjectionInterceptor,
  workStoreFor,
  workToolExtension,
} from '@/index';
import { WORK_INJECTED_EVENT, projectWorkInjected } from '@/events';
import type { WorkStore } from '@/types';

import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';
import { userInput } from './support/loop';

let fixture: AgentFixture | undefined;
let unregisterWorkProjection: (() => void) | undefined;

beforeAll(() => {
  unregisterWorkProjection = registerModelVisibleEvent(WORK_INJECTED_EVENT, projectWorkInjected);
});

afterAll(() => unregisterWorkProjection?.());

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

const USAGE = { inputTokens: 10, outputTokens: 4, cacheReadTokens: 0, cacheWriteTokens: 0 };

/**
 * 本包接进一次运行的那两样：配置口袋 + 工具贡献。
 *
 * **两样都要**，而且这正是接线这一层要守的东西：只给配置不给贡献，工具表里一个
 * `work_*` 都没有；只给贡献不给配置，贡献方拿不到自己那份配置，返回空表。两种失败
 * 都没有任何现象——模型只会如实回答"我做不到"。
 */
function workWiring(work: Record<string, unknown> = {}) {
  return {
    extensions: { [WORK_CONFIG_KEY]: work },
    toolExtensions: [workToolExtension()],
    runInterceptors: [workInjectionInterceptor],
  };
}

/** 本次运行那一份存储。**必须与装配用的是同一个实例**（按运行记忆一份）。 */
function storeOf(fixture: AgentFixture): WorkStore {
  const store = workStoreFor(fixture.run, { extensions: { [WORK_CONFIG_KEY]: {} } });
  if (store === undefined) {
    throw new Error('这条用例要一份工作项存储');
  }
  return store;
}

/** 一个只会说一句话的端点，同时把每次请求的正文留下来供断言。 */
function recordingTransport(): ModelTransport & { readonly texts: string[] } {
  const texts: string[] = [];
  return {
    id: 'recording',
    texts,
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      texts.push(
        request.messages
          .flatMap((message) => message.content)
          .map((block) => (block.kind === 'text' ? block.text : ''))
          .join('\n'),
      );
      yield { type: 'message_start', messageId: 'm-1' };
      yield { type: 'text_delta', text: '好' };
      yield { type: 'stop', reason: 'end_turn' };
      yield { type: 'usage', usage: USAGE };
    },
  };
}

describe('集成：工作项面接在一次运行上', () => {
  it('不给 work 配置即整块不装——模型看不到这三个工具', async () => {
    fixture = await makeAgentFixture({ attempts: [] });

    const agent = fixture.agent({ transport: recordingTransport(), systemPrompt: false });

    for (const name of WORK_TOOL_NAMES) {
      expect(agent.tools.map((tool) => tool.name)).not.toContain(name);
    }
  });

  it('给了 work 配置就装上三件套', async () => {
    fixture = await makeAgentFixture({ attempts: [] });

    const agent = fixture.agent({
      transport: recordingTransport(),
      systemPrompt: false,
      ...workWiring(),
    });

    for (const name of WORK_TOOL_NAMES) {
      expect(agent.tools.map((tool) => tool.name)).toContain(name);
    }
  });

  it('建树 → 推进 → 受阻 → 恢复 → 完成，全程只有一棵树', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const store = storeOf(fixture);
    const agent = fixture.agent({
      transport: recordingTransport(),
      systemPrompt: false,
      ...workWiring(),
    });
    const [create, update] = agent.tools.filter((tool) =>
      (WORK_TOOL_NAMES as readonly string[]).includes(tool.name),
    );
    const ctx = agent.toolContext;

    await create?.execute({ id: 'w1', title: '修校验器' }, ctx);
    await create?.execute({ id: 'w2', title: '跑测试', parentId: 'w1' }, ctx);
    await update?.execute({ id: 'w1', status: 'in_progress' }, ctx);
    await update?.execute(
      { id: 'w2', status: 'blocked', blockReason: 'awaiting-approval:ap-1' },
      ctx,
    );
    await update?.execute({ id: 'w2', status: 'pending' }, ctx);
    await update?.execute({ id: 'w2', status: 'done' }, ctx);

    const items = await store.load();
    // 一棵树：清单、后台作业、跨会话任务都是同一批对象，界面不必区分类型。
    expect(items.map((item) => item.id).sort()).toEqual(['w1', 'w2']);
    expect(items.find((item) => item.id === 'w2')?.status).toBe('done');
    // 离开受阻时原因必须被清掉——留着就是一条会让自动恢复复活已完成项的旧账。
    expect(items.find((item) => item.id === 'w2')?.blockReason).toBeUndefined();
  });

  it('视图每步注入，且模型请求里真的看得见', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const store = storeOf(fixture);
    await store.apply([
      {
        kind: 'create',
        item: {
          id: 'w1',
          title: '把校验器修好',
          status: 'in_progress',
          scope: 'session',
          assignee: { kind: 'self' },
          origin: { kind: 'model' },
        },
      },
    ]);
    const transport = recordingTransport();
    const agent = fixture.agent({ transport, systemPrompt: false, ...workWiring() });

    await agent.start({ input: userInput('接着干') });

    // 注入的是**进模型上下文的那段文本**，不是某个内部对象。
    expect(transport.texts.join('\n')).toContain('把校验器修好');
    expect((await fixture.records()).some((event) => event.type === 'work.injected')).toBe(true);
  });

  it('树没变就不重复注入——每步灌一份一模一样的清单是纯粹的浪费', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const store = storeOf(fixture);
    await store.apply([
      {
        kind: 'create',
        item: {
          id: 'w1',
          title: '只此一项',
          status: 'in_progress',
          scope: 'session',
          assignee: { kind: 'self' },
          origin: { kind: 'model' },
        },
      },
    ]);
    const agent = fixture.agent({
      transport: recordingTransport(),
      systemPrompt: false,
      ...workWiring(),
    });

    await agent.start({ input: userInput('第一次') });
    await agent.start({ input: userInput('第二次') });

    const injected = (await fixture.records()).filter((event) => event.type === 'work.injected');
    expect(injected).toHaveLength(1);
  });
});
