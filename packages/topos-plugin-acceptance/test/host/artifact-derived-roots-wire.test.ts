import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';
import { SUBAGENT_DISPATCH_CHOICES } from '@topos/plugin-subagent';

import { openWorkspace, provisionModel, withHost } from '@host-test/support.js';
import { startOfficialPluginRuntimeFixture } from '../fixtures/official-plugin-runtime.js';

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };
const REPORT = '# 验收\n只读子代理写入 owner 落点。';
const SIBLING = 'undeclared-sibling.txt';

function recordingTransport(): ModelTransport & { readonly requests: TransportRequest[] } {
  const requests: TransportRequest[] = [];
  return {
    id: 'recording',
    requests,
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      requests.push(request);
      yield { type: 'message_start', messageId: 'm1' };
      yield { type: 'text_delta', text: '好' };
      yield { type: 'stop', reason: 'end_turn' };
      yield { type: 'usage', usage: USAGE };
    },
  };
}

async function runAndInspect(packages: ReadonlySet<string>): Promise<readonly boolean[]> {
  const plugins = await startOfficialPluginRuntimeFixture(packages);
  const transport = recordingTransport();
  try {
    let found: readonly boolean[] = [];
    await withHost(
      async (host) => {
        await provisionModel(host);
        await openWorkspace(host);
        await host.createSession('s-artifact-roots', 'w1');

        let running = false;
        const idle = new Promise<void>((resolve, reject) => {
          const stop = host.onEnvelope((envelope) => {
            if (envelope.type !== 'status') {
              return;
            }
            if (envelope.phase === 'running') {
              running = true;
            } else if (running && envelope.phase === 'error') {
              stop();
              reject(new Error('Artifact 派生运行落点 Wire 失败。'));
            } else if (running && envelope.phase === 'idle') {
              stop();
              resolve();
            }
          });
        });
        await host.submit('s-artifact-roots', '干点活', 'workspace-write');
        await idle;

        const workspace = await host.workspaceOf('w1');
        found = ['out', 'drafts'].map((dirname) =>
          existsSync(path.join(workspace.scope.root, dirname)),
        );
      },
      {
        transport,
        pluginCatalog: plugins.host.catalog,
        pluginContributions: plugins.host.registry,
      },
    );
    expect(transport.requests).toHaveLength(1);
    return found;
  } finally {
    await plugins.dispose();
  }
}

describe('Artifact 派生运行落点 owner Wire', () => {
  it('真实 Artifact owner 与 required owner 启用时创建 out/drafts', async () => {
    expect(
      await runAndInspect(
        new Set(['@topos/plugin-artifact', '@topos/plugin-subagent', '@topos/plugin-work']),
      ),
    ).toEqual([true, true]);
  });

  it('Artifact owner 缺席时仍运行 Subagent，但不创建 out/drafts', async () => {
    expect(await runAndInspect(new Set(['@topos/plugin-subagent', '@topos/plugin-work']))).toEqual([
      false,
      false,
    ]);
  });

  it('只有 Artifact landing owner、没有派生运行 owner 时不创建 out/drafts', async () => {
    expect(await runAndInspect(new Set(['@topos/plugin-artifact', '@topos/plugin-work']))).toEqual([
      false,
      false,
    ]);
  });

  it('真实只读子代理可写 owner 落点，但不能写未声明的工作区同级文件', async () => {
    const plugins = await startOfficialPluginRuntimeFixture(
      new Set(['@topos/plugin-artifact', '@topos/plugin-subagent', '@topos/plugin-work']),
    );
    const transport = derivedChildTransport();
    try {
      await withHost(
        async (host) => {
          await provisionModel(host);
          await openWorkspace(host);
          await host.createSession('s-derived-child', 'w1');
          await new Promise<void>((resolve, reject) => {
            let running = false;
            const listener = (envelope: unknown): void => {
              const one = envelope as {
                type?: string;
                phase?: string;
                kind?: string;
                id?: string;
                frame?: { kind?: string; id?: string };
              };
              if (one.type === 'status' && one.phase === 'running') {
                running = true;
              }
              const request = one.type === 'frame' ? one.frame : undefined;
              if (request?.kind === 'request' && request.id !== undefined) {
                queueMicrotask(() => {
                  host.answerRequest('s-derived-child', request.id as string, {
                    type: 'input',
                    outcome: 'answered',
                    choiceId: SUBAGENT_DISPATCH_CHOICES.yes,
                  });
                });
              }
              if (running && one.type === 'status' && one.phase === 'error') {
                stop();
                reject(new Error('Host 派生运行 Wire 失败。'));
              } else if (running && one.type === 'status' && one.phase === 'idle') {
                stop();
                resolve();
              }
            };
            const stop = host.onEnvelope(listener);
            host.attach(listener, 's-derived-child', 0);
            void host.submit('s-derived-child', '派专家验收边界', 'workspace-write');
          });

          const workspace = await host.workspaceOf('w1');
          expectRestrictedChild(transport.requests);
          expect(readFileSync(path.join(workspace.scope.root, 'out', 'report.md'), 'utf8')).toBe(
            REPORT,
          );
          expect(existsSync(path.join(workspace.scope.root, SIBLING))).toBe(false);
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
  });
});

function derivedChildTransport(): ModelTransport & { readonly requests: TransportRequest[] } {
  const requests: TransportRequest[] = [];
  let parentTurns = 0;
  let childTurns = 0;
  return {
    id: 'derived-child',
    requests,
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      requests.push(request);
      const parent = (request.tools ?? []).some((tool) => tool.name === 'subagent_start');
      const turn = parent ? ++parentTurns : ++childTurns;
      yield { type: 'message_start', messageId: `${parent ? 'p' : 'c'}-${String(turn)}` };
      if (parent && turn === 1) {
        yield* toolCall('start', 'subagent_start', {
          expert: 'requirement-analyst',
          task: '产出一份验收报告，并检查工作区写入边界',
        });
      } else if (parent && turn === 2) {
        yield* toolCall('wait', 'subagent_wait', {});
      } else if (!parent && turn === 1) {
        yield* toolCall('owner-write', 'Bash', {
          command: `printf '# 验收\\n只读子代理写入 owner 落点。' > out/report.md`,
        });
      } else if (!parent && turn === 2) {
        yield* toolCall('escape', 'Bash', {
          command: `printf '越界' > ${SIBLING}`,
        });
      } else {
        yield { type: 'text_delta', text: '完成' };
        yield { type: 'stop', reason: 'end_turn' };
      }
      yield { type: 'usage', usage: USAGE };
    },
  };
}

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

function expectRestrictedChild(requests: readonly TransportRequest[]): void {
  const child = requests.filter(
    (request) => !(request.tools ?? []).some((tool) => tool.name === 'subagent_start'),
  );
  const tools = child.flatMap((request) => (request.tools ?? []).map((tool) => tool.name));
  expect(tools).toContain('artifact_publish');
  expect(tools).toContain('Bash');
  expect(tools).not.toContain('Write');
  expect(tools).not.toContain('Edit');

  const ownerWrite = child
    .flatMap((request) => request.messages)
    .flatMap((message) => (Array.isArray(message.content) ? message.content : []))
    .find(
      (part) =>
        (part as { kind?: string; callId?: string }).kind === 'tool_result' &&
        (part as { callId?: string }).callId === 'owner-write',
    ) as { readonly isError?: boolean } | undefined;
  expect(ownerWrite).toBeDefined();
  expect(ownerWrite?.isError).toBe(false);

  const escaped = child
    .flatMap((request) => request.messages)
    .flatMap((message) => (Array.isArray(message.content) ? message.content : []))
    .find(
      (part) =>
        (part as { kind?: string; callId?: string }).kind === 'tool_result' &&
        (part as { callId?: string }).callId === 'escape',
    ) as { readonly isError?: boolean } | undefined;
  expect(escaped).toBeDefined();
  expect(escaped?.isError).toBe(true);
}
