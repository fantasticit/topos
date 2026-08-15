/**
 * tasks 7.2 / 7.3：工作项接在**真的能跑的一次运行**上。
 *
 * 这里不测树的不变量（`test/work/tree.test.ts` 91 个用例已经测透），只测**接线**：
 * 工具真的装上了、视图真的每步注入、压缩真的够不着工作项状态。这三件事只有把
 * 组合根、循环、存储、压缩装在一起才成立，任何一层的替身都会让结论失效。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { WORK_TOOL_NAMES } from '@/tools/index';
import { createWorkStoreFor } from '@/composition/tools';
import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@/model/types';

import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';
import { userInput } from '../loop/support';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

const USAGE = { inputTokens: 10, outputTokens: 4, cacheReadTokens: 0, cacheWriteTokens: 0 };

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
      work: {},
    });

    for (const name of WORK_TOOL_NAMES) {
      expect(agent.tools.map((tool) => tool.name)).toContain(name);
    }
  });

  it('建树 → 推进 → 受阻 → 恢复 → 完成，全程只有一棵树', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const store = createWorkStoreFor(fixture.run);
    const agent = fixture.agent({
      transport: recordingTransport(),
      systemPrompt: false,
      work: { store },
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
    const store = createWorkStoreFor(fixture.run);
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
    const agent = fixture.agent({ transport, systemPrompt: false, work: { store } });

    await agent.start({ input: userInput('接着干') });

    // 注入的是**进模型上下文的那段文本**，不是某个内部对象。
    expect(transport.texts.join('\n')).toContain('把校验器修好');
    expect((await fixture.records()).some((event) => event.type === 'work.injected')).toBe(true);
  });

  it('树没变就不重复注入——每步灌一份一模一样的清单是纯粹的浪费', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const store = createWorkStoreFor(fixture.run);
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
      work: { store },
    });

    await agent.start({ input: userInput('第一次') });
    await agent.start({ input: userInput('第二次') });

    const injected = (await fixture.records()).filter((event) => event.type === 'work.injected');
    expect(injected).toHaveLength(1);
  });
});

describe('集成：压缩够不着工作项状态', () => {
  it('压缩遮蔽掉工作项更新之后，下一步注入的视图仍然完整', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const store = createWorkStoreFor(fixture.run);
    const transport = recordingTransport();
    // 走**装配好的自动压缩**那条路，而不是在用例里手工调一次 `compactSession`：
    // 手工那条路会拿主对话的客户端去发摘要请求，而它带着提示词缓存的前缀基线——
    // 这正是本轮撞出来的那个真问题（见 `composition/agent.ts` 里那段注释）。
    const agent = fixture.agent({
      transport,
      systemPrompt: false,
      work: { store },
      context: { mode: 'auto', limitTokens: 200, lifecycleId: 'life-1', keepRecentEvents: 2 },
    });
    await store.apply([
      {
        kind: 'create',
        item: {
          id: 'w1',
          title: '压不掉的计划',
          status: 'in_progress',
          scope: 'session',
          assignee: { kind: 'self' },
          origin: { kind: 'model' },
        },
      },
    ]);

    await agent.start({ input: userInput('第一次'.repeat(80)) });
    await agent.start({ input: userInput('第二次') });

    const types = (await fixture.records()).map((event) => event.type);
    expect(types).toContain('compaction.summary');
    // 计划活在工作项流里，压缩动的是模型历史——两条流，够不着。
    expect((await store.load()).map((item) => item.id)).toEqual(['w1']);
    // 上一条注入被摘要顶掉之后，下一步**重新注入**了：模型的计划不会凭空消失。
    expect(transport.texts.at(-1) ?? '').toContain('压不掉的计划');
  });
});
