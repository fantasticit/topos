/**
 * **接线：宿主必须把解析出来的 shell 交给 agent**（`topos-windows-runnable` D-W1）。
 *
 * `resolveAgentShell` 自己全绿不说明任何事——桌面宿主装配 `createAgent` 时一直
 * **不传** `shell`，于是 `createBashTool` 用它自己的缺省 `['/bin/bash','-c']`。
 * 那个文件在 Windows 上不存在，而这件事在 macOS 的开发机上永远看不出来。
 *
 * 判据落在**模型真正拿到的那条输出**上：把 shell 指向一个会打标记的脚本，
 * 标记出现即证明那条 argv 真的被用上了。断言"配置对象里有 shell 这个键"
 * 只能证明我们写过那一行。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { AGENT_SHELL_ENV } from '@topos/core/deploy';
import type {
  ConfinedArgv,
  ModelStreamChunk,
  ModelTransport,
  SandboxSeam,
  TransportRequest,
} from '@topos/core';

import { openWorkspace, provisionModel, withHost } from './support.js';

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

const MARKER = 'SHELL-WIRED-8f21';

/** 本用例只验 shell 接线；透传接缝避免把主机沙箱与临时数据根形态混进判据。 */
const passthrough: SandboxSeam = {
  confine: (argv): ConfinedArgv => ({
    backend: 'test-passthrough',
    argv: [...argv],
    enforcement: 'full',
    denialSignatures: [],
    runnerFailureRules: [],
  }),
};

let scriptDir: string | undefined;

afterEach(() => {
  if (scriptDir !== undefined) {
    fs.rmSync(scriptDir, { recursive: true, force: true });
    scriptDir = undefined;
  }
});

/** 一个假装自己是壳的脚本：不管交给它什么命令，都只打一个可辨认的标记。 */
function markerShell(): string {
  scriptDir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'topos-shell-')));
  const file = path.join(scriptDir, 'marker-shell');
  fs.writeFileSync(file, `#!/bin/sh\necho ${MARKER}\n`);
  fs.chmodSync(file, 0o755);
  return file;
}

/** 先要求跑一条命令，拿到结果之后就收工——否则循环会一直重复调同一个工具。 */
function bashThenStopTransport(): ModelTransport {
  let asked = false;
  return {
    id: 'bash-then-stop',
    async *stream(_request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      yield { type: 'message_start', messageId: asked ? 'm2' : 'm1' };
      if (asked) {
        yield { type: 'text_delta', text: '跑完了' };
        yield { type: 'stop', reason: 'end_turn' };
      } else {
        asked = true;
        yield { type: 'tool_call_start', callId: 'c1', name: 'Bash' };
        yield { type: 'tool_call_input_delta', callId: 'c1', partialJson: '{"command":"echo hi"}' };
        yield { type: 'tool_call_end', callId: 'c1' };
        yield { type: 'stop', reason: 'tool_use' };
      }
      yield { type: 'usage', usage: USAGE };
    },
  };
}

/** 跑一次会话，把这一路发出去的信封全收下来。 */
async function transcriptOf(env: Readonly<Record<string, string | undefined>>): Promise<string> {
  return withHost(
    async (host) => {
      await openWorkspace(host);
      await provisionModel(host);
      await host.createSession('wired', 'w1');

      const seen: unknown[] = [];
      let started = false;
      let done = (): void => undefined;
      const settled = new Promise<void>((resolve) => {
        done = resolve;
      });
      const listener = (envelope: unknown): void => {
        seen.push(envelope);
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
      await host.submit('wired', '干点活', 'workspace-write');
      await settled;
      return seen.map((envelope) => JSON.stringify(envelope)).join('');
    },
    { transport: bashThenStopTransport(), env, sandbox: passthrough },
  );
}

describe('宿主装配 agent 时把 shell 传下去', () => {
  it('Bash 起的是解析出来的那个壳，不是 `createBashTool` 的缺省', async () => {
    const text = await transcriptOf({ [AGENT_SHELL_ENV]: markerShell() });

    expect(text).toContain(MARKER);
  });
});
