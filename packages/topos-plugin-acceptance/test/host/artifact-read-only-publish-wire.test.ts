/**
 * **只读运行里 `artifact_publish` 交付得出去吗**——62 节那句「这两件工具不受只读运行的
 * 写入限制」的真接线验收。
 *
 * - 派生运行：经子代理插件真实的派生路径起一位只读专家（`requirement-analyst`），它的
 *   可写根由组合根按 owner 声明的落点给出；它调 `artifact_publish` 必须成功并进资料库。
 * - 主运行：无人值守的只读主运行今天**拿不到**交付落点（组合根只把落点交给派生运行，
 *   `narrowPolicyForUnattended` 又收掉主目录），于是交付失败、62 节那句在这一格不成立。
 *   那一条写成 `it.fails`：口子正由 `openspec/changes/topos-readonly-write-boundary/`
 *   诊断修复，修好那天它会翻红，提醒把 `.fails` 摘掉。
 */
import { describe, expect, it } from 'vitest';

import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';
import { parseUnattendedPreapproval } from '@topos/core';
import { SUBAGENT_DISPATCH_CHOICES } from '@topos/plugin-subagent';

import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';
import { openWorkspace, provisionModel, withHost } from '@host-test/support.js';

import { startOfficialPluginRuntimeFixture } from '../fixtures/official-plugin-runtime.js';

const OWNER = '@topos/plugin-artifact';
const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };
/** 真起宿主 + 派生运行，单条要十几到二十秒；给足时限，免得 `.fails` 那条靠超时「失败」。 */
const TIMEOUT_MS = 120_000;
const PACKAGES = new Set([
  '@topos/plugin-artifact',
  '@topos/plugin-subagent',
  '@topos/plugin-work',
]);

type Recording = ModelTransport & { readonly requests: TransportRequest[] };

function* toolCall(
  callId: string,
  name: string,
  input: unknown,
): Generator<ModelStreamChunk, void> {
  yield { type: 'tool_call_start', callId, name };
  yield { type: 'tool_call_input_delta', callId, partialJson: JSON.stringify(input) };
  yield { type: 'tool_call_end', callId };
  yield { type: 'stop', reason: 'tool_use' };
}

function* done(): Generator<ModelStreamChunk, void> {
  yield { type: 'text_delta', text: '完成' };
  yield { type: 'stop', reason: 'end_turn' };
}

const publish = (name: string) =>
  toolCall('publish', 'artifact_publish', { name, contents: '# 结论\n只读运行里的交付。' });

/** 父运行派一位只读专家；子运行只做一件事：交付。 */
function derivedTransport(): Recording {
  const requests: TransportRequest[] = [];
  let parentTurns = 0;
  let childTurns = 0;
  return {
    id: 'read-only-derived-publish',
    requests,
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      requests.push(request);
      const parent = (request.tools ?? []).some((tool) => tool.name === 'subagent_start');
      const turn = parent ? ++parentTurns : ++childTurns;
      yield { type: 'message_start', messageId: `${parent ? 'p' : 'c'}-${String(turn)}` };
      if (parent && turn === 1) {
        yield* toolCall('start', 'subagent_start', {
          expert: 'requirement-analyst',
          task: '产出一份验收报告并交付',
        });
      } else if (parent && turn === 2) {
        yield* toolCall('wait', 'subagent_wait', {});
      } else if (!parent && turn === 1) {
        yield* publish('derived-report.md');
      } else {
        yield* done();
      }
      yield { type: 'usage', usage: USAGE };
    },
  };
}

function mainTransport(): Recording {
  const requests: TransportRequest[] = [];
  return {
    id: 'read-only-main-publish',
    requests,
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      requests.push(request);
      yield { type: 'message_start', messageId: `m-${String(requests.length)}` };
      if (requests.length === 1) {
        yield* publish('main-report.md');
      } else {
        yield* done();
      }
      yield { type: 'usage', usage: USAGE };
    },
  };
}

/** 交付那一次调用的工具结果（取自之后某一轮请求里回给模型的那一段）。 */
function publishResult(requests: readonly TransportRequest[]): { readonly isError?: boolean } {
  const part = requests
    .flatMap((request) => request.messages)
    .flatMap((message) => (Array.isArray(message.content) ? message.content : []))
    .find(
      (one) =>
        (one as { kind?: string }).kind === 'tool_result' &&
        (one as { callId?: string }).callId === 'publish',
    ) as { readonly isError?: boolean } | undefined;
  expect(part).toBeDefined();
  return part ?? {};
}

function search(host: ToposHost) {
  return dispatchControl(host, {
    jsonrpc: '2.0',
    id: 'search',
    method: 'plugin.call',
    params: { pluginId: OWNER, method: 'library.search', params: { workspaceId: 'w1' } },
  });
}

/** 跑到空闲；途中出现的确认请求（派发确认）一律答「是」。 */
async function runToIdle(host: ToposHost, sessionId: string, start: () => Promise<unknown>) {
  await new Promise<void>((resolve, reject) => {
    let running = false;
    const listener = (envelope: unknown): void => {
      const one = envelope as {
        type?: string;
        phase?: string;
        frame?: { kind?: string; id?: string };
      };
      if (one.type === 'status' && one.phase === 'running') {
        running = true;
      }
      const request = one.type === 'frame' ? one.frame : undefined;
      if (request?.kind === 'request' && request.id !== undefined) {
        queueMicrotask(() => {
          host.answerRequest(sessionId, request.id as string, {
            type: 'input',
            outcome: 'answered',
            choiceId: SUBAGENT_DISPATCH_CHOICES.yes,
          });
        });
      }
      if (running && one.type === 'status' && (one.phase === 'idle' || one.phase === 'error')) {
        stop();
        resolve();
      }
    };
    const stop = host.onEnvelope(listener);
    host.attach(listener, sessionId, 0);
    start().catch(reject);
  });
}

async function withArtifactHost(
  transport: Recording,
  run: (host: ToposHost) => Promise<void>,
): Promise<void> {
  const plugins = await startOfficialPluginRuntimeFixture(PACKAGES);
  try {
    await withHost(
      async (host) => {
        await provisionModel(host);
        await openWorkspace(host);
        await run(host);
      },
      {
        transport,
        pluginCatalog: plugins.host.catalog,
        pluginContributions: plugins.host.registry,
      },
    );
  } finally {
    await plugins.dispose();
  }
}

describe('只读运行里的 artifact_publish', () => {
  it(
    '派生运行的只读档位：只读专家经子代理派生路径交付成功并进资料库',
    async () => {
      const transport = derivedTransport();
      await withArtifactHost(transport, async (host) => {
        await host.createSession('s-derived', 'w1');
        await runToIdle(host, 's-derived', () =>
          host.submit('s-derived', '派专家写报告并交付', 'workspace-write'),
        );

        const child = transport.requests.filter(
          (request) => !(request.tools ?? []).some((tool) => tool.name === 'subagent_start'),
        );
        // 子运行确实是只读的：工具表里没有 Write / Edit。
        const tools = child.flatMap((request) => (request.tools ?? []).map((tool) => tool.name));
        expect(tools).toContain('artifact_publish');
        expect(tools).not.toContain('Write');
        expect(publishResult(child).isError).toBe(false);
        expect(await search(host)).toMatchObject({ result: [{ name: 'derived-report.md' }] });
      });
    },
    TIMEOUT_MS,
  );

  /*
   * 已知口子：无人值守的只读主运行没有交付落点。修复见
   * `openspec/changes/topos-readonly-write-boundary/`；修好后本条翻红，届时摘掉 `.fails`。
   */
  it.fails(
    '只读主运行（无人值守）：artifact_publish 交付成功并进资料库',
    async () => {
      const transport = mainTransport();
      await withArtifactHost(transport, async (host) => {
        await host.createSession('s-main', 'w1');
        await runToIdle(host, 's-main', () =>
          host.submit(
            's-main',
            '写报告并交付',
            'read-only',
            undefined,
            parseUnattendedPreapproval({ approvedMode: 'read-only', allowedViolations: [] }),
          ),
        );

        expect(publishResult(transport.requests).isError).toBe(false);
        expect(await search(host)).toMatchObject({ result: [{ name: 'main-report.md' }] });
      });
    },
    TIMEOUT_MS,
  );
});
