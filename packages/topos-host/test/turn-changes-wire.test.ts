/**
 * **接线：宿主真跑一轮时，写入工具的改前内容被记成这一轮的改动（U07）。**
 *
 * 判据是这一轮收场、回到空闲之后经控制面取得到这一轮、且撤销真的把文件删掉——
 * 只验「观察者被传了」的话，配置里有那个键而工具面没用上它，用例照样是绿的。
 */
import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import type {
  ConfinedArgv,
  ModelStreamChunk,
  ModelTransport,
  SandboxSeam,
  TransportRequest,
} from '@topos/core';

import { turnChangeMethods } from '@/turn-changes-rpc.js';

import { openWorkspace, provisionModel, withHost } from './support.js';

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

const passthrough: SandboxSeam = {
  confine: (argv): ConfinedArgv => ({
    backend: 'test-passthrough',
    argv: [...argv],
    enforcement: 'full',
    denialSignatures: [],
    runnerFailureRules: [],
  }),
};

function writeThenStopTransport(target: () => string): ModelTransport {
  let asked = false;
  return {
    id: 'write-then-stop',
    async *stream(_request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      yield { type: 'message_start', messageId: asked ? 'm2' : 'm1' };
      if (asked) {
        yield { type: 'text_delta', text: '写好了' };
        yield { type: 'stop', reason: 'end_turn' };
      } else {
        asked = true;
        const input = JSON.stringify({ path: target(), contents: '新文件\n' });
        yield { type: 'tool_call_start', callId: 'c1', name: 'Write' };
        yield { type: 'tool_call_input_delta', callId: 'c1', partialJson: input };
        yield { type: 'tool_call_end', callId: 'c1' };
        yield { type: 'stop', reason: 'tool_use' };
      }
      yield { type: 'usage', usage: USAGE };
    },
  };
}

describe('宿主运行一轮时记下本轮改动', () => {
  it('写入工具新建的文件出现在这一轮的改动里，撤销后文件不在了', async () => {
    let target = '';
    await withHost(
      async (host) => {
        await openWorkspace(host);
        await provisionModel(host);
        await host.createSession('wired', 'w1');
        const workspace = await host.workspaceOf('w1');
        target = path.join(workspace.scope.root, 'made-by-turn.txt');

        let started = false;
        let done = (): void => undefined;
        const settled = new Promise<void>((resolve) => {
          done = resolve;
        });
        const listener = (envelope: unknown): void => {
          const status = envelope as { type?: string; phase?: string };
          if (status.type !== 'status') {
            return;
          }
          if (status.phase === 'running') {
            started = true;
          } else if (status.phase === 'idle' && started) {
            done();
          }
        };
        host.onEnvelope(listener);
        host.attach(listener, 'wired', 0);
        await host.submit('wired', '新建一个文件', 'workspace-write');
        await settled;

        expect(fs.readFileSync(target, 'utf8')).toBe('新文件\n');
        const params = { workspaceId: 'w1', sessionId: 'wired' };
        const listed = await turnChangeMethods['session.changes.list'](host, params);
        expect(listed.turns).toHaveLength(1);
        const runId = listed.turns[0]!.runId;
        const view = await turnChangeMethods['session.changes.get'](host, { ...params, runId });
        expect(view.files.map((file) => [file.path, file.kind])).toEqual([
          ['made-by-turn.txt', 'created'],
        ]);

        await turnChangeMethods['session.changes.revert'](host, { ...params, runId });
        expect(fs.existsSync(target)).toBe(false);
      },
      { transport: writeThenStopTransport(() => target), sandbox: passthrough },
    );
  });
});
