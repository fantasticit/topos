/**
 * **跨插件**：记忆跨压缩存活。
 *
 * ## 为什么这条用例住在验收包
 *
 * 它的两端分属两个插件——记忆注入坐 `inject`（40），自动压缩坐 `history-rewrite`（25，
 * 排在注入之前，因为它遮蔽历史）。此前它住在上下文插件里，代价是上下文插件为它
 * devDepend 记忆插件：删掉记忆插件，上下文插件的用例就编译不过。验收包本来就装着全部
 * 官方插件，两端都走真实 `activate()` 交出来的拦截器，经 `AgentConfig.runInterceptors`
 * 进同一份座次。
 *
 * ## 它守的是什么
 *
 * 压缩把上一条记忆注入**遮蔽**之后，注入器必须在下一步**重新注入**——
 * 它的幂等判据是"这一行现在还看得见吗"，而不是"这个进程注入过没有"。
 * 判据落在**投影出来的模型历史**与**真的发出去的那份请求**上，两者必须一致：
 * 只对上一个，说明中间还有第二条拼装历史的路。
 */
import fs from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  beginRun,
  createAgent,
  createProcessContext,
  deriveMessages,
  openSessionContext,
  openWorkspaceContext,
  type Agent,
  type ConfinedArgv,
  type ModelStreamChunk,
  type ModelTransport,
  type SandboxSeam,
  type SessionEvent,
  type TransportRequest,
} from '@topos/core';
import { COMPACTION_SUMMARY_EVENT, CONTEXT_CONFIG_KEY } from '@topos/plugin-context';
import {
  MEMORY_CONFIG_KEY,
  MEMORY_CONTEXT_EVENT,
  memoryToolExtension,
  type MemoryContextEvent,
} from '@topos/plugin-memory';
import {
  capturePluginContributionGenerationSnapshot,
  materializePluginEventInterceptorGeneration,
} from '@topos/plugin-runtime';

import {
  createOfficialPluginRuntimeFixture,
  type OfficialPluginRuntimeFixture,
} from '../fixtures/cli-official-plugin-runtime.js';

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
});

const USAGE = { inputTokens: 10, outputTokens: 4, cacheReadTokens: 0, cacheWriteTokens: 0 };
const WINDOWS_TEST_SHELL = [
  'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
  '-NoLogo',
  '-NoProfile',
  '-NonInteractive',
  '-Command',
] as const;

/** 只报告事实的假沙箱：这条用例一次子进程都不跑，不该去真机上探测沙箱后端。 */
function fakeSandbox(): SandboxSeam {
  return {
    confine(argv: readonly string[]): ConfinedArgv {
      return {
        backend: 'fake',
        argv: ['fake-confine', ...argv],
        enforcement: 'full',
        denialSignatures: ['Operation not permitted'],
        runnerFailureRules: [],
      };
    },
  };
}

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

describe('跨插件集成：记忆跨压缩存活', () => {
  it('压缩把上一条注入遮蔽之后，下一步重新注入，投影里仍然逐字可见', async () => {
    const plugins: OfficialPluginRuntimeFixture = await createOfficialPluginRuntimeFixture([
      'work',
      'memory',
      'context',
    ]);
    cleanups.push(() => plugins.revoke());
    const { interceptors } = materializePluginEventInterceptorGeneration(
      capturePluginContributionGenerationSnapshot(plugins.registry),
    );

    const home = fs.realpathSync.native(
      fs.mkdtempSync(path.join(tmpdir(), 'topos-memory-compaction-')),
    );
    const transport = recordingTransport();
    const runtime = createProcessContext({ home, sandbox: fakeSandbox(), transport });
    const workspace = await openWorkspaceContext(runtime, { userId: 'u1', workspaceId: 'w1' });
    const session = openSessionContext(workspace, { sessionId: 's1' });
    const run = beginRun(session, { runId: 'r1' });
    fs.mkdirSync(workspace.scope.root, { recursive: true });
    cleanups.push(async () => {
      run.dispose();
      workspace.dispose();
      runtime.dispose();
      await rm(home, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
    });

    // 走**装配好的自动压缩**那条路，而不是手工调一次 `compactSession`：
    // 手工那条路绕开了组合根，压缩与注入的先后就不再是生产里的先后——
    // 而"压缩排在注入之前"正是这条用例赖以成立的前提。
    const agent = createAgent(run, {
      modelName: 'topos-test-model',
      deploymentMode: 'workspace-write',
      requiredEnforcement: 'full',
      transport,
      systemPrompt: false,
      ...(process.platform === 'win32' ? { shell: WINDOWS_TEST_SHELL } : {}),
      retry: { baseDelayMs: 0, sleep: async () => {} },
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
      runInterceptors: interceptors,
    });
    await writeMemory(agent, WORKSPACE_TEXT);

    await agent.start({ input: [{ type: 'user.message', text: QUERY.repeat(60) }] });
    await agent.start({ input: [{ type: 'user.message', text: QUERY }] });

    const records = await session.log.records();
    const events = records.map((record) => record.value);
    expect(
      events.map((event) => (event.type === 'extension' ? event.extType : event.type)),
    ).toContain(COMPACTION_SUMMARY_EVENT);
    // **重新**注入：被摘要顶掉之后模型确实看不见了，此时不重发等于记忆凭空消失。
    expect(
      contextsOf(events).filter((one) => one.payload.text.includes(WORKSPACE_TEXT)),
    ).toHaveLength(2);
    // 而且重发的那条落在压缩边界之后——否则它根本投影不出来。
    const lastContext = contextsOf(events).at(-1);
    expect(lastContext).toBeDefined();
    const projected = deriveMessages(session.sessionId, records, {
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
