/**
 * **整轮停了之后跟的那句"该怎么办"，得指着真正的病因说。**
 *
 * `run-driver.ts` 从前的判据只有一条：`error.code === 'TOOL_EXECUTION_IMPOSSIBLE'`
 * 就发沙箱那句话。而这个运行错误码是**一整族 never-ran 共用的**——`sandbox-unavailable`
 * 与 `launch-failed` 领到的是同一段文字。于是工作目录不在盘上的时候，转录里弹出的是
 * 「macOS 上走的是 seatbelt……二进制不在预期位置或被安全策略拦住了」，**一个字都没提
 * 工作目录**。那正是 `sandbox-root.ts` 开头痛斥的那类指错方向的线索，只是把"去查 PATH"
 * 换成了"去查沙箱后端"。
 *
 * ## 判据为什么不写死中文
 *
 * 两条断言都拿**措辞的出处**去比，而不是抄一份字面量：措辞住在 `@topos/doctor` 的
 * `attribution-report.ts`（判定看码、措辞看判定，那一半随时会改），抄进用例等于让
 * 改一句中文红一条用例——而那种用例只会拖着人不敢改文案。这里要钉的是**归因**：
 * 这一档给的是"工作目录"那一段，不是"沙箱后端"那一段。
 */
import { rmSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import type {
  ConfinedArgv,
  ModelStreamChunk,
  ModelTransport,
  SandboxSeam,
  TransportRequest,
} from '@topos/core';
import { attributeRunFailure, failureRemedyOf } from '@topos/doctor';
import { describe, expect, it } from 'vitest';

import { ToposHost } from '@/host.js';
import { sandboxRemedyOf } from '@/sandbox-remedy.js';

import { provisionModel } from './support.js';

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

/**
 * **一个真的能包出命令行的接缝，只是它什么都不限制。**
 *
 * 要的不是"沙箱不可用"那条路——那条已经有用例了。这里要的恰恰相反：沙箱接得上、
 * `Bash` 装得上、命令真的被 spawn，然后**因为工作目录不在盘上而起不来**。
 * 本机（macOS）的真 seatbelt 会把不存在的工作区根当成非法策略拒掉，走不到那一步。
 */
let removeBeforeSpawn: string | undefined;

const passthrough: SandboxSeam = {
  confine: (argv): ConfinedArgv => {
    if (removeBeforeSpawn !== undefined && argv.some((part) => part.includes('echo hi'))) {
      rmSync(removeBeforeSpawn, { recursive: true, force: true });
      removeBeforeSpawn = undefined;
    }
    return {
      backend: 'test-passthrough',
      argv: [...argv],
      // 宿主要求的是 `partial`；给 `full` 才不会在核对那一步先被挡下来。
      enforcement: 'full',
      denialSignatures: [],
      runnerFailureRules: [],
    };
  },
};

/** 一开口就要跑命令的端点，随后闭嘴——重复同一个调用会把用例挂死。 */
function bashCallingTransport(): ModelTransport {
  let asked = false;
  return {
    id: 'bash-calling',
    async *stream(_request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      yield { type: 'message_start', messageId: 'm1' };
      if (asked) {
        yield { type: 'text_delta', text: '那我不跑命令了' };
        yield { type: 'stop', reason: 'end_turn' };
        yield { type: 'usage', usage: USAGE };
        return;
      }
      asked = true;
      yield { type: 'tool_call_start', callId: 'c1', name: 'Bash' };
      yield { type: 'tool_call_input_delta', callId: 'c1', partialJson: '{"command":"echo hi"}' };
      yield { type: 'tool_call_end', callId: 'c1' };
      yield { type: 'stop', reason: 'tool_use' };
      yield { type: 'usage', usage: USAGE };
    },
  };
}

interface NoticeEvent {
  readonly type?: string;
  readonly message?: string;
}

/** 帧流里那些通知的正文。**结构化地取**，不靠对整包 JSON 做子串匹配。 */
function noticeTextOf(envelopes: readonly unknown[]): string {
  const said: string[] = [];
  for (const envelope of envelopes) {
    const frame = (envelope as { frame?: { kind?: string; event?: NoticeEvent } }).frame;
    if (frame?.kind === 'event' && frame.event?.type === 'notice') {
      said.push(frame.event.message ?? '');
    }
  }
  return said.join('\n');
}

describe('工作目录不在盘上导致整轮终止', () => {
  it('转录里给的是"工作目录"那一段，不是沙箱那一段', async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'topos-run-remedy-'));
    const host = new ToposHost({
      home,
      homedir: home,
      env: {},
      sandbox: passthrough,
      transport: bashCallingTransport(),
    });
    try {
      await host.createWorkspace('w1', 'w1');
      host.selectWorkspace('w1');
      await provisionModel(host);
      // 在沙箱完成路径校验后、真正 spawn 前移走目录，保留不可恢复的启动失败。
      const root = (await host.workspaceOf('w1')).scope.root;
      removeBeforeSpawn = root;
      await host.createSession('s1', 'w1');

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
      host.attach(listener, 's1', 0);
      await host.submit('s1', '跑个命令', 'workspace-write');
      await settled;

      const said = noticeTextOf(seen);
      // 正面：这一档的措辞出处是 `tool-launch-failed`，不是随便哪一句话。
      const launchFailed = failureRemedyOf(
        attributeRunFailure({
          status: 'error',
          errorCode: 'TOOL_EXECUTION_IMPOSSIBLE',
          toolErrorCodes: ['launch-failed'],
        }) ?? { cause: 'tool-launch-failed' },
      );
      expect(said).toContain(launchFailed.what);
      // 反面：**不许**把沙箱那段接上去——这一档与沙箱后端毫无关系。
      expect(said).not.toContain(sandboxRemedyOf());
    } finally {
      removeBeforeSpawn = undefined;
      host.dispose();
      await rm(home, { recursive: true, force: true, maxRetries: 20 });
    }
  });
});
