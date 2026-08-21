/**
 * **完全访问这一档在桌面宿主上是接得通的，而且每一次都留痕。**
 *
 * 运行时那侧一直认得 `danger-full-access`（`execConfigOf` 的 `confinable`、core 的
 * `resolveSandboxMode`），但控制面把它当非法参数打了回去——于是那条分支在桌面端
 * **一次都没走到过**，一个看起来完整的档位实际上不存在。
 *
 * 接通它的同时必须留痕：这是唯一一档**不经沙箱接缝**的执行（`topos-sandbox` D2），
 * 与插件不受限那条同一性质——「模型这次不受限」是最不该悄悄发生的一类事实。
 * 留痕的形态照抄 `emitUnconfined`：逐次一条 `warn` 通知帧，而不是选中那一刻
 * 说一次就算数（选中是会话级的粘性状态，之后第十句话时屏幕上什么都不剩）。
 */
import { describe, expect, it } from 'vitest';

import { SandboxUnavailableError } from '@topos/core';
import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';

import { dispatchControl } from '@/control.js';
import { RUN_UNCONFINED_CODE } from '@/run-driver.js';
import type { ToposHost } from '@/host.js';
import type { SandboxOption } from '@/types.js';

import { openWorkspace, provisionModel, withHost } from './support.js';

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

function sayingTransport(): ModelTransport {
  return {
    id: 'saying',
    async *stream(_request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      yield { type: 'message_start', messageId: 'm1' };
      yield { type: 'text_delta', text: '好' };
      yield { type: 'stop', reason: 'end_turn' };
      yield { type: 'usage', usage: USAGE };
    },
  };
}

/** 本机没有沙箱后端。macOS 的 seatbelt 是可用的，不注入就走不到那条路。 */
const NO_SANDBOX = {
  confine: (): never => {
    throw new SandboxUnavailableError([]);
  },
};

/**
 * 跑完一轮，把这条会话收到的**通知码**交出来。
 *
 * 只看码不看措辞：码是宿主与界面之间的契约，措辞是随时会改的文案。
 * 收场的判据是「`running` 之后又见到 `idle`」——不是睡一觉再看。
 */
async function noticeCodesOfRuns(
  host: ToposHost,
  sessionId: string,
  mode: SandboxOption,
  times: number,
): Promise<readonly string[]> {
  await openWorkspace(host);
  await provisionModel(host);
  await host.createSession(sessionId, 'w1');
  const codes: string[] = [];
  let started = false;
  let done = (): void => undefined;
  const listener = (envelope: unknown): void => {
    const frame = (envelope as { frame?: { event?: { type?: string; code?: string } } }).frame;
    if (frame?.event?.type === 'notice' && frame.event.code !== undefined) {
      codes.push(frame.event.code);
    }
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
  host.attach(listener, sessionId, 0);
  for (let round = 0; round < times; round += 1) {
    started = false;
    const settled = new Promise<void>((resolve) => {
      done = resolve;
    });
    // 上一轮收场了才发下一句：并发提交会被排队，那测的就不是「连跑两轮」了。
    await host.submit(sessionId, '干活', mode);
    await settled;
  }
  return codes;
}

async function noticeCodesOfRun(
  host: ToposHost,
  sessionId: string,
  mode: SandboxOption,
): Promise<readonly string[]> {
  return noticeCodesOfRuns(host, sessionId, mode, 1);
}

describe('完全访问这一档', () => {
  it('控制面收下 danger-full-access，并原样交到 driver 手里', async () => {
    const seen: string[] = [];
    await withHost(
      async (host) => {
        await provisionModel(host);
        await openWorkspace(host);
        await host.createSession('s-full', 'w1');
        const reply = await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 1,
          method: 'session.submit',
          params: { sessionId: 's-full', text: '干活', sandboxMode: 'danger-full-access' },
        });
        expect(['result' in reply, seen]).toEqual([true, ['danger-full-access']]);
      },
      {
        driver: async (_host, submit) => {
          seen.push(submit.sandboxMode);
        },
      },
    );
  });

  it('认不出来的档位仍然被打回去，没有被顺手放宽', async () => {
    await withHost(async (host) => {
      await provisionModel(host);
      await openWorkspace(host);
      await host.createSession('s-bad', 'w1');
      const reply = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 2,
        method: 'session.submit',
        params: { sessionId: 's-bad', text: '干活', sandboxMode: 'anything-goes' },
      });
      expect('error' in reply).toBe(true);
    });
  });

  it('这一档跑起来，帧流里逐次留下一条不受限的告警', async () => {
    await withHost(
      async (host) => {
        expect(await noticeCodesOfRun(host, 's-trace', 'danger-full-access')).toContain(
          RUN_UNCONFINED_CODE,
        );
      },
      { transport: sayingTransport() },
    );
  });

  /**
   * **「逐次」只有连跑两轮才证得了。**
   *
   * 上一条只跑一轮：留痕若是挂在会话上（选中那一刻说一次就算数），它同样会通过——
   * 而那正是这条帧刻意不采用的形态。选中是会话级的粘性状态，用户挑完之后发的第十句
   * 话，屏幕上不该什么提醒都不剩。
   *
   * 顺带钉住命令工具那条分支补上之后这条留痕**没有被顶掉也没有被加倍**：工具不再
   * 补第二层告警（同一件事在转录里出现两遍，读者会学会忽略它），所以两轮就是两条。
   */
  it('同一条会话里连跑两轮，两轮各留一条——不是选中那一刻说一次就算数', async () => {
    await withHost(
      async (host) => {
        const codes = await noticeCodesOfRuns(host, 's-twice', 'danger-full-access', 2);

        expect(codes.filter((code) => code === RUN_UNCONFINED_CODE)).toHaveLength(2);
      },
      { transport: sayingTransport() },
    );
  });

  it('受限档位不留这条告警：留了就等于每一轮都在喊狼来了', async () => {
    await withHost(
      async (host) => {
        expect(await noticeCodesOfRun(host, 's-safe', 'workspace-write')).not.toContain(
          RUN_UNCONFINED_CODE,
        );
      },
      { transport: sayingTransport() },
    );
  });

  /*
   * 这一档在桌面端**唯一说得出的行为差别**：它不经沙箱接缝，所以本机没有后端时
   * 命令工具照样装得上。没有这一条，前面几条只证明了「一个字符串传下去了」。
   */
  it('本机没有沙箱后端时，只有这一档还装得上命令工具', async () => {
    await withHost(
      async (host) => {
        expect(await noticeCodesOfRun(host, 's-nosb-full', 'danger-full-access')).not.toContain(
          'SANDBOX_REMEDY',
        );
      },
      { transport: sayingTransport(), sandbox: NO_SANDBOX },
    );
  });

  it('同一台没有后端的机器上，受限档仍然说得出该配什么', async () => {
    await withHost(
      async (host) => {
        expect(await noticeCodesOfRun(host, 's-nosb-ws', 'workspace-write')).toContain(
          'SANDBOX_REMEDY',
        );
      },
      { transport: sayingTransport(), sandbox: NO_SANDBOX },
    );
  });
});
