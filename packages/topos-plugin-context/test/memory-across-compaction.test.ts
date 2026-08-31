/**
 * **跨包**：记忆跨压缩存活。
 *
 * ## 为什么这条用例住在这里
 *
 * 它的两端分属两个包——**记忆在 `@topos/plugin-memory`**（工具面 + 每步注入，order 40），
 * **自动压缩在本包**（order 25，排在注入之前，因为它遮蔽历史）。
 *
 * 源头是 `packages/topos-core/test/integration/memory-lifecycle.test.ts` 里的
 * `describe('集成：记忆跨压缩存活')`，随那份用例一起从 core 搬走——记忆整块外置之后
 * core 里没有任何东西会注入记忆，那条在那边已经无法成立。它没有跟着其余七条去
 * `@topos/plugin-memory`，理由是**依赖方向**：本包为了那条跨包座次用例已经
 * devDepend 了 `@topos/plugin-memory`，反过来再加一条就成环。而本包同时引得到两端。
 *
 * ## 它守的是什么
 *
 * 压缩把上一条记忆注入**遮蔽**之后，注入器必须在下一步**重新注入**——
 * 它的幂等判据是"这一行现在还看得见吗"，而不是"这个进程注入过没有"。
 * 判据落在**投影出来的模型历史**与**真的发出去的那份请求**上，两者必须一致：
 * 只对上一个，说明中间还有第二条拼装历史的路。
 */
import { afterAll, afterEach, describe, expect, it } from 'vitest';

import { activateKernelPluginDefinition, createKernelPluginRegistry } from '@topos/core';
import { CONTEXT_BUILTIN_PLUGIN } from '@/builtin-plugin';

import { MEMORY_BUILTIN_PLUGIN } from '@topos/plugin-memory/node';
const registry = createKernelPluginRegistry();
await activateKernelPluginDefinition(registry, CONTEXT_BUILTIN_PLUGIN, { provenance: 'builtin' });
await activateKernelPluginDefinition(registry, MEMORY_BUILTIN_PLUGIN, { provenance: 'builtin' });
afterAll(() => registry.dispose());
import { CONTEXT_CONFIG_KEY } from '@/runtime';
import {
  MEMORY_CONFIG_KEY,
  MEMORY_CONTEXT_EVENT,
  memoryToolExtension,
  type MemoryContextEvent,
} from '@topos/plugin-memory';
import {
  deriveMessages,
  type Agent,
  type ModelStreamChunk,
  type ModelTransport,
  type SessionEvent,
  type TransportRequest,
} from '@topos/core';

import { makeAgentFixture, type AgentFixture } from './support/agent';
import { userInput } from './support/loop';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

const USAGE = { inputTokens: 10, outputTokens: 4, cacheReadTokens: 0, cacheWriteTokens: 0 };
const WINDOWS_TEST_SHELL = [
  'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
  '-NoLogo',
  '-NoProfile',
  '-NonInteractive',
  '-Command',
] as const;

/** 一个只会说一句话的端点，同时把每次请求的正文留下来。 */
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

/**
 * 查询与记忆共享「部署 / 署脚 / 脚本」这几个二元词元——检索是 BM25，
 * 用例必须自己保证查得到，否则测的就是分词而不是接线。
 */
const QUERY = '部署脚本这次怎么跑';
const WORKSPACE_TEXT = '部署脚本必须先跑数据库迁移再重启服务';

/** 经**模型工具面**写一条记忆。这是运行时里唯一会往记忆写字节的入口。 */
async function writeMemory(agent: Agent, text: string): Promise<void> {
  const tool = agent.tools.find((one) => one.name === 'memory_write');
  expect(tool).toBeDefined();
  const result = await tool?.execute({ text }, agent.toolContext);
  expect(result?.ok).toBe(true);
}

function contextsOf(events: readonly SessionEvent[]): readonly MemoryContextEvent[] {
  return events.filter(
    (event): event is MemoryContextEvent =>
      event.type === 'extension' && event.extType === MEMORY_CONTEXT_EVENT,
  );
}

describe('跨包集成：记忆跨压缩存活', () => {
  it('压缩把上一条注入遮蔽之后，下一步重新注入，投影里仍然逐字可见', async () => {
    fixture = await makeAgentFixture();
    const transport = recordingTransport();
    // 走**装配好的自动压缩**那条路，而不是手工调一次 `compactSession`：
    // 手工那条路绕开了组合根，压缩与注入的先后就不再是生产里的先后——
    // 而"压缩排在注入之前"正是这条用例赖以成立的前提。
    const agent = fixture.agent({
      transport,
      systemPrompt: false,
      ...(process.platform === 'win32' ? { shell: WINDOWS_TEST_SHELL } : {}),
      extensions: {
        [MEMORY_CONFIG_KEY]: {},
        [CONTEXT_CONFIG_KEY]: {
          mode: 'auto',
          limitTokens: 200,
          lifecycleId: 'life-1',
          keepRecentEvents: 2,
        },
      },
      toolExtensions: [memoryToolExtension()],
    });
    await writeMemory(agent, WORKSPACE_TEXT);

    await agent.start({ input: userInput(QUERY.repeat(60)) });
    await agent.start({ input: userInput(QUERY) });

    const events = await fixture.records();
    expect(events.map((event) => event.type)).toContain('compaction.summary');
    // **重新**注入：被摘要顶掉之后模型确实看不见了，此时不重发等于记忆凭空消失。
    expect(
      contextsOf(events).filter((one) => one.payload.text.includes(WORKSPACE_TEXT)),
    ).toHaveLength(2);
    // 而且重发的那条落在压缩边界之后——否则它根本投影不出来。
    const records = await fixture.session.log.records();
    const lastContext = contextsOf(events).at(-1);
    expect(lastContext).toBeDefined();
    const projected = deriveMessages(fixture.session.sessionId, records, {
      audience: { runId: lastContext?.payload.runId ?? '' },
    })
      .messages.filter((message) => message.origin.sourceType === MEMORY_CONTEXT_EVENT)
      .flatMap((message) => message.content)
      .map((block) => (block.kind === 'text' ? block.text : ''))
      .join('\n');
    expect(projected).toContain(WORKSPACE_TEXT);
    expect(transport.texts.at(-1) ?? '').toContain(WORKSPACE_TEXT);
  });
});
