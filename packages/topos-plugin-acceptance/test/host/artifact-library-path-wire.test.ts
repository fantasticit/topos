import { stat } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';
import type { ServerFrame } from '@topos/core/protocol';

import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';
import { openWorkspace, provisionModel, withHost } from '@host-test/support.js';

import { startOfficialPluginRuntimeFixture } from '../fixtures/official-plugin-runtime.js';

const OWNER = '@topos/plugin-artifact';
const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

interface RecordingTransport {
  readonly transport: ModelTransport;
  readonly toolSnapshots: readonly string[][];
}

function recordingTransport(publishOnce: boolean): RecordingTransport {
  const toolSnapshots: string[][] = [];
  let publish = publishOnce;
  return {
    toolSnapshots,
    transport: {
      id: 'artifact-library-path-wire',
      async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
        toolSnapshots.push((request.tools ?? []).map((tool) => tool.name));
        yield { type: 'message_start', messageId: `m${String(toolSnapshots.length)}` };
        if (publish) {
          publish = false;
          yield { type: 'tool_call_start', callId: 'publish-1', name: 'artifact_publish' };
          yield {
            type: 'tool_call_input_delta',
            callId: 'publish-1',
            partialJson: JSON.stringify({ name: 'owner.txt', contents: 'owner bytes' }),
          };
          yield { type: 'tool_call_end', callId: 'publish-1' };
          yield { type: 'stop', reason: 'tool_use' };
        } else {
          yield { type: 'text_delta', text: '完成' };
          yield { type: 'stop', reason: 'end_turn' };
        }
        yield { type: 'usage', usage: USAGE };
      },
    },
  };
}

async function runToIdle(host: ToposHost, sessionId: string): Promise<void> {
  let running = false;
  let resolveCompletion!: () => void;
  let rejectCompletion!: (error: unknown) => void;
  const completion = new Promise<void>((resolve, reject) => {
    resolveCompletion = resolve;
    rejectCompletion = reject;
  });
  const stop = host.onEnvelope((envelope) => {
    if (envelope.type !== 'status' || envelope.sessionId !== sessionId) {
      return;
    }
    if (envelope.phase === 'running') {
      running = true;
    } else if (running && envelope.phase === 'idle') {
      resolveCompletion();
    } else if (running && envelope.phase === 'error') {
      rejectCompletion(new Error('Artifact 私有资料库路径 Wire 运行失败。'));
    }
  });
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<never>((_resolve, reject) => {
    timeout = setTimeout(
      () => reject(new Error('Artifact 私有资料库路径 Wire 等待运行收场超时。')),
      10_000,
    );
  });
  try {
    const submitted = Promise.resolve().then(() =>
      host.submit(sessionId, '交付一份文件', 'workspace-write'),
    );
    await Promise.race([Promise.all([submitted, completion]), timedOut]);
  } finally {
    clearTimeout(timeout);
    stop();
  }
}

async function exists(target: string): Promise<boolean> {
  try {
    return (await stat(target)).isDirectory();
  } catch {
    return false;
  }
}

function search(host: ToposHost, workspaceId: string) {
  return dispatchControl(host, {
    jsonrpc: '2.0',
    id: workspaceId,
    method: 'plugin.call',
    params: { pluginId: OWNER, method: 'library.search', params: { workspaceId } },
  });
}

describe('Artifact owner 私有资料库路径', () => {
  it('真实空 catalog 不提供工具、控制面，也不创建 owner 目录', async () => {
    const plugins = await startOfficialPluginRuntimeFixture(new Set());
    const recording = recordingTransport(false);
    try {
      await withHost(
        async (host) => {
          await provisionModel(host);
          await openWorkspace(host, 'absent');
          await host.createSession('absent-session', 'absent');
          await runToIdle(host, 'absent-session');
          const workspace = await host.workspaceOf('absent');

          expect(
            recording.toolSnapshots.every((tools) => !tools.includes('artifact_publish')),
          ).toBe(true);
          expect(await exists(path.join(workspace.scope.dir, 'library'))).toBe(false);
          expect(await search(host, 'absent')).toMatchObject({
            error: { data: { code: 'PLUGIN_NOT_FOUND' } },
          });
        },
        {
          transport: recording.transport,
          pluginCatalog: plugins.host.catalog,
          pluginContributions: plugins.host.registry,
        },
      );
    } finally {
      await plugins.dispose();
    }
  });

  it('active owner 写入私有目录，撤销后不再向新工作区复活且不删除既有事实', async () => {
    const plugins = await startOfficialPluginRuntimeFixture(new Set([OWNER]));
    const recording = recordingTransport(true);
    try {
      await withHost(
        async (host) => {
          await provisionModel(host);
          await openWorkspace(host, 'active');
          await host.createSession('active-session', 'active');
          await runToIdle(host, 'active-session');
          const active = await host.workspaceOf('active');
          const activeLibrary = path.join(active.scope.dir, 'library');

          expect(recording.toolSnapshots.some((tools) => tools.includes('artifact_publish'))).toBe(
            true,
          );
          const publishFrames = (
            host.sessions.framesAfter('active-session', 0) as readonly ServerFrame[]
          ).filter(
            (frame) =>
              frame.kind === 'event' &&
              frame.event.type === 'tool.finished' &&
              frame.event.name === 'artifact_publish',
          );
          if (
            publishFrames[0]?.kind === 'event' &&
            publishFrames[0].event.type === 'tool.finished'
          ) {
            expect(
              publishFrames[0].event.status,
              JSON.stringify(publishFrames[0].event.error),
            ).toBe('ok');
          }
          expect(await exists(activeLibrary)).toBe(true);
          expect(await search(host, 'active')).toMatchObject({
            result: [{ name: 'owner.txt' }],
          });

          await plugins.host.revoke();
          expect(
            plugins.host.registry.list().filter((contribution) => contribution.plugin.id === OWNER),
          ).toEqual([]);
          await host.createWorkspace('revoked', 'revoked');
          host.selectWorkspace('revoked');
          await host.createSession('revoked-session', 'revoked');
          await runToIdle(host, 'revoked-session');
          const revoked = await host.workspaceOf('revoked');

          expect(recording.toolSnapshots.at(-1)).not.toContain('artifact_publish');
          expect(await exists(path.join(revoked.scope.dir, 'library'))).toBe(false);
          expect(await exists(activeLibrary)).toBe(true);
          expect(await search(host, 'revoked')).toMatchObject({
            error: { data: { code: 'PLUGIN_CONTROL_UNAVAILABLE' } },
          });
        },
        {
          transport: recording.transport,
          pluginCatalog: plugins.host.catalog,
          pluginContributions: plugins.host.registry,
        },
      );
    } finally {
      await plugins.dispose();
    }
  });
});
