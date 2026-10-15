import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';

import { type ModelStreamChunk, type ModelTransport, type TransportRequest } from '@topos/core';
import { MEMORY_ORGANIZER_MODEL_SLOT, MEMORY_PROPOSAL_ASSIGNEE_KIND } from '@topos/plugin-memory';
import {
  DEFAULT_WORK_STREAM_ID,
  WORK_RECORD_TYPE,
  applyWorkOperation,
  type WorkItem,
  type WorkOperation,
  workRootOf,
} from '@topos/plugin-work';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';
import type { AgentEnvelope } from '@/types.js';
import {
  assignModel,
  openWorkspace,
  provisionModel,
  withHost as platformWithHost,
} from '@host-test/support.js';

import {
  startOfficialPluginRuntimeFixture,
  type OfficialPluginRuntimeFixture,
} from '../fixtures/official-plugin-runtime.js';

const SESSION_ID = 'memory-work-wire';
const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

let plugins: OfficialPluginRuntimeFixture;

beforeAll(async () => {
  plugins = await startOfficialPluginRuntimeFixture(
    new Set(['@topos/plugin-memory', '@topos/plugin-work']),
  );
});

afterAll(async () => {
  await plugins?.dispose();
});

function transport(): ModelTransport {
  let turn = 0;
  return {
    id: 'memory-work-wire',
    async *stream(_request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      turn += 1;
      yield { type: 'message_start', messageId: `memory-work-${String(turn)}` };
      yield { type: 'text_delta', text: `完成 ${String(turn)}` };
      yield { type: 'stop', reason: 'end_turn' };
      yield { type: 'usage', usage: USAGE };
    },
  };
}

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function bodyOf(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

function completion(response: ServerResponse): void {
  response.writeHead(200, { 'content-type': 'application/json' });
  response.end(
    JSON.stringify({
      id: 'memory-organizer-wire',
      object: 'chat.completion',
      created: 1,
      model: 'memory-organizer',
      choices: [
        {
          index: 0,
          message: {
            role: 'assistant',
            content: JSON.stringify([
              {
                operation: 'add',
                suggested: { scope: 'workspace', text: '由恢复轮次生成的候选事实' },
                reason: '明确陈述',
              },
            ]),
          },
          finish_reason: 'stop',
        },
      ],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    }),
  );
}

async function listen(server: ReturnType<typeof createServer>): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('Memory organizer 测试服务没有取得端口。');
  }
  return address.port;
}

async function close(server: ReturnType<typeof createServer>): Promise<void> {
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error === undefined ? resolve() : reject(error))),
  );
}

function runToIdle(host: ToposHost, sessionId: string, text: string): Promise<void> {
  let running = false;
  let finish!: () => void;
  let fail!: (error: Error) => void;
  const settled = new Promise<void>((resolve, reject) => {
    finish = resolve;
    fail = reject;
  });
  const listener = (envelope: AgentEnvelope): void => {
    if (envelope.type !== 'status' || envelope.sessionId !== sessionId) {
      return;
    }
    if (envelope.phase === 'running') {
      running = true;
    } else if (running && envelope.phase === 'idle') {
      finish();
    } else if (running && envelope.phase === 'error') {
      fail(new Error('Memory Work Wire 运行失败。'));
    }
  };
  const release = host.onEnvelope(listener);
  host.attach(listener, sessionId);
  return Promise.all([host.submit(sessionId, text, 'workspace-write'), settled]).then(
    () => release(),
    (error: unknown) => {
      release();
      throw error;
    },
  );
}

async function memoryWorkItems(host: ToposHost): Promise<readonly WorkItem[]> {
  const workspace = await host.workspaceOf('w1');
  const events = workspace.process.storage.createEventStore(workRootOf(workspace.scope.dir));
  let items: readonly WorkItem[] = [];
  for await (const record of events.read(DEFAULT_WORK_STREAM_ID)) {
    const value = record.value as { readonly type?: unknown; readonly op?: unknown };
    if (value.type !== WORK_RECORD_TYPE || value.op === undefined) {
      continue;
    }
    const applied = applyWorkOperation(items, value.op as WorkOperation);
    if (!applied.ok) {
      throw new Error(`Memory Work Wire 无法折叠工作项：${applied.message}`);
    }
    items = applied.items;
  }
  return items.filter(
    (item) =>
      item.assignee.kind === 'extension' && item.assignee.extKind === MEMORY_PROPOSAL_ASSIGNEE_KIND,
  );
}

function memoryOwnerId(): string {
  const owner = plugins.host.catalog.find((entry) =>
    entry.manifest.declares.controls.includes('memory.proposals.list'),
  );
  if (owner === undefined) {
    throw new Error('Memory owner 未声明候选控制面。');
  }
  return owner.manifest.id;
}

async function proposals(host: ToposHost): Promise<readonly { readonly id: string }[]> {
  const reply = await dispatchControl(host, {
    jsonrpc: '2.0',
    id: 'memory-proposals',
    method: 'plugin.call',
    params: {
      pluginId: memoryOwnerId(),
      method: 'memory.proposals.list',
      params: { status: 'pending' },
    },
  });
  if (!('result' in reply)) {
    throw new Error(`Memory 候选查询失败：${JSON.stringify(reply)}`);
  }
  return (reply.result as { readonly proposals: readonly { readonly id: string }[] }).proposals;
}

describe('Memory 候选任务经 Work owner 的真实运行接线', () => {
  it('主运行关闭后的旧执行失败，由下一轮 recovery 接管并完成同一工作项', async () => {
    const pluginNotices: string[] = [];
    const organizerEntered = deferred();
    const releaseFirstOrganizer = deferred();
    const firstOrganizerResponded = deferred();
    let organizerCalls = 0;
    const server = createServer((request, response) => {
      void (async () => {
        if (request.url !== '/v1/chat/completions') {
          response.writeHead(404).end();
          return;
        }
        const body = JSON.parse(await bodyOf(request)) as { readonly stream?: boolean };
        expect(body.stream).toBe(false);
        organizerCalls += 1;
        if (organizerCalls === 1) {
          organizerEntered.resolve();
          await releaseFirstOrganizer.promise;
        }
        completion(response);
        if (organizerCalls === 1) {
          firstOrganizerResponded.resolve();
        }
      })();
    });
    const port = await listen(server);
    try {
      await platformWithHost(
        async (host) => {
          await provisionModel(host);
          await host.upsertModel(
            {
              id: 'memory-organizer-wire',
              displayName: 'Memory organizer wire',
              baseUrl: `http://127.0.0.1:${String(port)}/v1`,
              model: 'memory-organizer',
              fillUsage: [],
            },
            'wire-key',
          );
          await assignModel(host, MEMORY_ORGANIZER_MODEL_SLOT.key, 'memory-organizer-wire');
          const settingsReply = await dispatchControl(host, {
            jsonrpc: '2.0',
            id: 'enable-memory-proposals',
            method: 'plugin.call',
            params: {
              pluginId: memoryOwnerId(),
              method: 'memory.settings.update',
              params: { proposalFormation: true },
            },
          });
          expect(settingsReply).toMatchObject({
            result: { proposalFormation: true },
          });
          await openWorkspace(host);
          await host.createSession(SESSION_ID, 'w1');

          await Promise.all([
            runToIdle(host, SESSION_ID, '第一轮记录事实'),
            organizerEntered.promise,
          ]);
          const [firstItem] = await memoryWorkItems(host);
          expect(firstItem).toMatchObject({ status: 'in_progress' });

          releaseFirstOrganizer.resolve();
          await firstOrganizerResponded.promise;
          expect(await proposals(host)).toEqual([]);

          await runToIdle(host, SESSION_ID, '第二轮触发恢复');
          await expect
            .poll(async () =>
              (await memoryWorkItems(host)).find((item) => item.id === firstItem?.id),
            )
            .toMatchObject({ status: 'done' });
          await expect
            .poll(async () => (await proposals(host)).map((proposal) => proposal.id))
            .toContain(`${String(firstItem?.id)}:0`);
          expect(organizerCalls).toBeGreaterThanOrEqual(2);
          expect(pluginNotices.filter((line) => line.includes('PLUGIN_LOAD_FAILED'))).toEqual([]);
        },
        {
          transport: transport(),
          pluginCatalog: plugins.host.catalog,
          pluginContributions: plugins.host.registry,
          onPluginNotice: (line) => pluginNotices.push(line),
        },
      );
    } finally {
      releaseFirstOrganizer.resolve();
      await close(server);
    }
  });

  it('未安装 Work 时 Memory 基础运行与通用 ready 仍正常降级', async () => {
    const memoryOnlyCatalog = plugins.host.catalog.filter(
      (entry) => entry.manifest.id === '@topos/plugin-memory',
    );
    await platformWithHost(
      async (host) => {
        await provisionModel(host);
        await openWorkspace(host);
        await host.createSession('memory-without-work', 'w1');
        await runToIdle(host, 'memory-without-work', '仅使用基础记忆能力');
        expect(host.sessions.require('memory-without-work').phase).toBe('idle');
      },
      {
        transport: transport(),
        pluginCatalog: memoryOnlyCatalog,
        pluginContributions: plugins.host.registry,
      },
    );
  });
});
