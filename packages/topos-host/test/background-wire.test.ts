/**
 * **接线：模型挂到后台的那条命令，真的活过了这一轮。**
 *
 * 判据落在**这一轮收场之后那个进程还在不在**上，不落在"配置对象里有 background
 * 这个键"——后者只能证明我们写过那一行。本仓为同一件事栽过：`createJobManager`
 * 两个阶段没有生产调用者，实现、用例、导出一样不缺。
 *
 * 收场那一条同样要钉死：会话归档必须连带收走它起的进程，否则"数得清、杀得掉"
 * 只是一句在正常路径上成立的话。
 */
import { describe, expect, it } from 'vitest';

import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';

import { openWorkspace, provisionModel, withHost } from './support.js';

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

/** 一条不会自己结束的命令：只有被收走才会停。 */
const SERVICE = `${process.execPath} -e 'setInterval(() => {}, 1000)'`;

/** 先挂一条后台命令，拿到结果就收工——否则循环会一直重复调同一个工具。 */
function backgroundThenStop(): ModelTransport {
  let asked = false;
  return {
    id: 'background-then-stop',
    async *stream(_request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      yield { type: 'message_start', messageId: asked ? 'm2' : 'm1' };
      if (asked) {
        yield { type: 'text_delta', text: '起好了' };
        yield { type: 'stop', reason: 'end_turn' };
      } else {
        asked = true;
        yield { type: 'tool_call_start', callId: 'c1', name: 'Bash' };
        yield {
          type: 'tool_call_input_delta',
          callId: 'c1',
          partialJson: JSON.stringify({ command: SERVICE, runInBackground: true }),
        };
        yield { type: 'tool_call_end', callId: 'c1' };
        yield { type: 'stop', reason: 'tool_use' };
      }
      yield { type: 'usage', usage: USAGE };
    },
  };
}

/** 跑完一轮（等到相位落回 idle）。 */
async function runOneTurn(host: Parameters<Parameters<typeof withHost>[0]>[0]): Promise<void> {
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
  host.attach(listener, 'bg', 0);
  await host.security.writeSettings('w1', 'workspace', { mode: 'autonomous' });
  await host.submit('bg', '起个服务', 'danger-full-access');
  await settled;
}

describe('宿主把后台进程接到会话上', () => {
  it('这一轮收场之后，模型挂到后台的那条命令仍然在跑', async () => {
    await withHost(
      async (host) => {
        await openWorkspace(host);
        await provisionModel(host);
        await host.createSession('bg', 'w1');

        await runOneTurn(host);

        const running = host.background.of('bg').list();
        expect(running.map((entry) => entry.status)).toEqual(['running']);
        // 收干净，别把一条 setInterval 留在跑测试的机器上。
        host.background.of('bg').killAll();
      },
      { transport: backgroundThenStop() },
    );
  }, 60_000);

  it('用户按停不收走它——按停说的是「这一轮别干了」，不是「关掉我的服务」', async () => {
    await withHost(
      async (host) => {
        await openWorkspace(host);
        await provisionModel(host);
        await host.createSession('bg', 'w1');
        await runOneTurn(host);

        host.interruptSession('bg');

        /*
         * 与成员那条**刻意相反**（Host 的 `plugin-lifecycle-interrupt-wire.test.ts` 与
         * Team 的 `plugin-lifecycle.test.ts` 共同证明：按停要连带掐成员）。
         * 成员执行的是这次任务的一部分，后台进程的全部意义是活过这一轮——把它一并
         * 掐掉，用户每按一次停就顺手关掉自己的开发服务器，而屏幕上没有一处说得出为什么。
         */
        expect(
          host.background
            .of('bg')
            .list()
            .map((entry) => entry.status),
        ).toEqual(['running']);
        host.background.of('bg').killAll();
      },
      { transport: backgroundThenStop() },
    );
  }, 60_000);

  it('会话归档时连带收走它起的每一条——作用域没了，挂在下面的进程也不该继续跑', async () => {
    await withHost(
      async (host) => {
        await openWorkspace(host);
        await provisionModel(host);
        await host.createSession('bg', 'w1');
        await runOneTurn(host);
        // 归档之后 `of` 交出的是一份新的，因此要先把旧的这份攥在手里再看它。
        const before = host.background.of('bg');
        expect(before.list().map((entry) => entry.status)).toEqual(['running']);

        await host.archiveSession('bg');

        expect(before.list().map((entry) => entry.status)).toEqual(['killed']);
        // 归档之后再问要拿到一份**新的**空表：留着旧的等于让归档过的会话继续记账。
        expect(host.background.of('bg').list()).toEqual([]);
      },
      { transport: backgroundThenStop() },
    );
  }, 60_000);
});
