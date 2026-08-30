/**
 * **跨包**：压缩够不着工作项状态。
 *
 * ## 为什么这条用例住在这里
 *
 * 它的两端分属两个包——**工作项在 `@topos/plugin-work`**（树、存储、每步注入的视图），
 * **自动压缩在本包**（`auto-compact.ts`，由 `register.ts` 以 order 25 注册成拦截器，
 * 只在 `extensions[CONTEXT_CONFIG_KEY].mode === 'auto'` 时装上）。
 *
 * 源头是 `packages/topos-core/test/integration/work-lifecycle.test.ts` 里的
 * `describe('集成：压缩够不着工作项状态')`。上下文管理外置之后 core 的 `AgentConfig`
 * 上不再有 `context` 字段，那个 describe 在 core 里**触发不了任何压缩**：
 * 断言 `compaction.summary` 存在的那一行会永远红，而它要守的性质半点没变。
 * 于是整块搬到拥有压缩那一端的本包，配置写法改成 `extensions` 口袋里的
 * `CONTEXT_CONFIG_KEY`。`work-lifecycle.test.ts` 剩下的用例全是 core 自己的，一字未动。
 *
 * ## 它守的是什么
 *
 * 工作项活在**工作项流**里，压缩改写的是**模型历史**——两条流，压缩够不着。
 * 反过来说，被摘要顶掉的那份视图必须在下一步**重新注入**，否则模型的计划
 * 会随一次压缩凭空消失，而没有任何一处报错。
 */
import { afterAll, afterEach, describe, expect, it } from 'vitest';

import { activateKernelPluginDefinition, createKernelPluginRegistry } from '@topos/core';
import { CONTEXT_BUILTIN_PLUGIN } from '@/builtin-plugin';

import { WORK_BUILTIN_PLUGIN } from '@topos/plugin-work';
const registry = createKernelPluginRegistry();
await activateKernelPluginDefinition(registry, CONTEXT_BUILTIN_PLUGIN, { provenance: 'builtin' });
await activateKernelPluginDefinition(registry, WORK_BUILTIN_PLUGIN, { provenance: 'builtin' });
afterAll(() => registry.dispose());
import { CONTEXT_CONFIG_KEY } from '@/runtime';
import { WORK_CONFIG_KEY, workStoreFor, workToolExtension } from '@topos/plugin-work';
import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@core/model/types';

import { makeAgentFixture, type AgentFixture } from './support/agent';
import { userInput } from './support/loop';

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

describe('跨包集成：压缩够不着工作项状态', () => {
  it('压缩遮蔽掉工作项更新之后，下一步注入的视图仍然完整', async () => {
    fixture = await makeAgentFixture();
    /*
     * **本次运行那一份工作项存储**（按运行记忆一份）。它此前是 core 的
     * `createWorkStoreFor(run)`；工作项外置之后 core 不再持有它，而"必须是同一个实例"
     * 这条要求一个字没变——用例这一侧问的与装配那一侧问的是同一个 `workStoreFor`。
     */
    const workConfig = { extensions: { [WORK_CONFIG_KEY]: {} } };
    const store = workStoreFor(fixture.run, workConfig);
    if (store === undefined) {
      throw new Error('这条用例要一份工作项存储');
    }
    const transport = recordingTransport();
    // 走**装配好的自动压缩**那条路，而不是在用例里手工调一次 `compactSession`：
    // 手工那条路会拿主对话的客户端去发摘要请求，而它带着提示词缓存的前缀基线——
    // `register.ts` 里 `modelClientOf(run, { ...config, cache: false })` 那一行正为此存在。
    const agent = fixture.agent({
      transport,
      systemPrompt: false,
      toolExtensions: [workToolExtension()],
      extensions: {
        ...workConfig.extensions,
        [CONTEXT_CONFIG_KEY]: {
          mode: 'auto',
          limitTokens: 200,
          lifecycleId: 'life-1',
          keepRecentEvents: 2,
        },
      },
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
