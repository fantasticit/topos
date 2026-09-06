/**
 * **一次运行炸了，不许打死 sidecar，也不许悄悄收场。**
 *
 * ## 两件事，一个源头
 *
 * `defaultDriver` 末尾是 `void agent.start(...).finally(...)`——`void` 把那个 promise
 * 丢掉，`finally` 不吃掉 rejection。于是模型端点断了、工具抛了、预算炸了，都会变成
 * 一个**无人处理的 rejection**，而 Node 22 对此的默认反应是打印堆栈并退出进程：
 * 用户看到的是一串 `ECONNRESET`，**整个客户端连同其余所有会话一起死**。
 *
 * 就算不死，`finally` 里只把状态设回 `idle`——那和"顺利跑完"在界面上长得**一模一样**。
 * 用户等来的是一个什么都没说的沉默结束，这是最贵的一类静默失败。
 *
 * ## 判据
 *
 * 落在**用户看得见的东西**上：一条带原因的错误，以及会话确实回到了可再提交的状态。
 */
import { describe, expect, it } from 'vitest';

import { SandboxUnavailableError } from '@topos/core';
import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';

import { openWorkspace, provisionModel, withHost } from './support.js';

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

/** 正常说一句话就收工的端点。 */
function sayingTransport(text: string): ModelTransport {
  return {
    id: 'saying',
    async *stream(_request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      yield { type: 'message_start', messageId: 'm1' };
      yield { type: 'text_delta', text };
      yield { type: 'stop', reason: 'end_turn' };
      yield { type: 'usage', usage: USAGE };
    },
  };
}

/**
 * 一开口就要求跑命令的端点：模拟"模型第一步就用 Bash"。
 *
 * 沙箱在这台机器上不可用时（Windows 没配那个原生启动器就是这样），`confine()` 抛
 * `SANDBOX_UNAVAILABLE` → 工具失败码 `sandbox-unavailable` → 分类 `never-ran`
 * → **必须终止运行**。用户实测撞到的原话是「工具 bash 的调用根本没有执行，
 * 直接终止了」，而那一刻屏幕上没有任何说得出下一步的话。
 */
function bashCallingTransport(): ModelTransport {
  // 只在第一轮要求跑命令：工具表里没有 `Bash` 之后，一直重复同一个调用的假端点
  // 会把这条用例挂死——那是端点替身的形态问题，不是被测行为。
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
      yield {
        type: 'tool_call_input_delta',
        callId: 'c1',
        partialJson: '{"command":"echo hi"}',
      };
      yield { type: 'tool_call_end', callId: 'c1' };
      yield { type: 'stop', reason: 'tool_use' };
      yield { type: 'usage', usage: USAGE };
    },
  };
}

/** 一开口就炸的端点：模拟"模型那一路整条断了"。 */
function explodingTransport(): ModelTransport {
  return {
    id: 'exploding',
    // eslint-disable-next-line require-yield
    async *stream(_request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      throw new Error('端点连不上');
    },
  };
}

describe('运行中途抛错', () => {
  it('把原因告诉用户——沉默收场和顺利跑完在界面上长得一模一样', async () => {
    await withHost(
      async (host) => {
        await openWorkspace(host);
        await provisionModel(host);
        await host.createSession('doomed', 'w1');

        const seen: unknown[] = [];
        /*
         * **注册与订阅必须是同一个函数引用。**
         *
         * `emitFrame` 遍历的是 `onEnvelope` 注册过的那些，再按 `attached` 过滤。
         * 两处传不同的匿名函数，帧一条都收不到——只剩广播的状态，于是这条用例会
         * 因为"看不见"而误判成"没发"。
         *
         * 等的是**跑起来之后**的那个 `idle`：`attach` 自己会先发一条当前状态，
         * 拿它当收尾会在 run 还没开始时就结束等待。
         */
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
        host.attach(listener, 'doomed', 0);
        await host.submit('doomed', '干点活', 'workspace-write');
        await settled;

        const text = seen.map((envelope) => JSON.stringify(envelope)).join('');
        expect(text).toContain('端点连不上');
        const terminal = [...seen]
          .reverse()
          .find(
            (envelope) =>
              (envelope as { type?: string; phase?: string }).type === 'status' &&
              (envelope as { type?: string; phase?: string }).phase === 'idle',
          ) as { reason?: unknown } | undefined;
        expect(terminal?.reason).toEqual(expect.any(String));
      },
      { transport: explodingTransport() },
    );
  });

  /**
   * **这条的契约变了**（`topos-windows-runnable` D-W5）。
   *
   * 从前：沙箱不可用 → 模型第一次调 `Bash` → `sandbox-unavailable` → `never-ran`
   * → 终止整轮，那句"该配什么"跟在讣告后面。
   *
   * 现在：宿主在会话开始前就判得出来，于是**工具表里没有 `Bash`**，那句话在运行
   * 开头就发出去。判据仍是同一条——**那句可操作的话到了帧流里**——但多了一条：
   * 运行不再因此终止，用户手上还有读写与查找。
   */
  it('命令跑不了时，说得出这台机器上该配什么', async () => {
    await withHost(
      async (host) => {
        await openWorkspace(host);
        await provisionModel(host);
        await host.createSession('nosandbox', 'w1');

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
        host.attach(listener, 'nosandbox', 0);
        await host.submit('nosandbox', '跑个命令', 'workspace-write');
        await settled;

        /*
         * 判据是**那句可操作的话到了帧流里**。core 那句"本主机上没有可用的沙箱后端"
         * 对运维够用，但它说不出下一步；而下一步取决于部署，这里就是部署方。
         */
        const text = seen.map((envelope) => JSON.stringify(envelope)).join('');
        expect(text).toContain('SANDBOX_REMEDY');
        // 且**不再因此终止**：模型手上还有读写与查找，这一轮该正常收场。
        expect(text).toContain('"status":"ok"');
      },
      {
        transport: bashCallingTransport(),
        // **注入一个没有后端的沙箱**：本机（macOS）的 seatbelt 是可用的，
        // 不注入就跑到真沙箱里去了，那条路走不到。
        sandbox: {
          confine: () => {
            throw new SandboxUnavailableError([]);
          },
        },
      },
    );
  });

  it('炸完之后这个会话还能再提交——一次失败不该把它废掉', async () => {
    await withHost(
      async (host) => {
        await openWorkspace(host);
        await provisionModel(host);
        await host.createSession('doomed2', 'w1');

        const settled = new Promise<void>((resolve) => {
          const stop = host.onEnvelope((envelope) => {
            const status = envelope as { type?: string; phase?: string };
            if (status.type === 'status' && status.phase === 'idle') {
              stop();
              resolve();
            }
          });
        });
        await host.submit('doomed2', '干点活', 'workspace-write');
        await settled;

        // 预算没还回去的话，这一句会卡在队列里再也不跑。
        expect(host.runBudget.full).toBe(false);
        await expect(host.submit('doomed2', '再来一次', 'workspace-write')).resolves.toBeDefined();
      },
      { transport: explodingTransport() },
    );
  });
});

/**
 * **有区分力的那一层。**
 *
 * 上面两条由 core 自己发的事件撑着——把 driver 的 `.catch` 整个拿掉它们照样绿，
 * 只多出一行 vitest 的 `Unhandled Rejection`。也就是说它们守不住"进程会不会死"
 * 这件事，而那才是这次改动真正在防的。
 *
 * 这里构造一个让 `agent.start()` **真的 reject** 的路径：一个抛错的客户端监听器。
 * 它顺着 `events` 回调冒泡回 core，是个完全真实的失败模式——一个客户端的渲染
 * 出了岔子，不该把整个 sidecar 连同其余所有会话一起带走。
 */
describe('客户端监听器抛错', () => {
  it('运行收得了场：预算归还、会话还能再提交', async () => {
    await withHost(
      async (host) => {
        await openWorkspace(host);
        await provisionModel(host);
        await host.createSession('rude', 'w1');

        const listener = (envelope: unknown): void => {
          if ((envelope as { type?: string }).type === 'frame') {
            throw new Error('渲染这一帧时炸了');
          }
        };
        host.onEnvelope(listener);
        host.attach(listener, 'rude', 0);
        const polite: unknown[] = [];
        let started = false;
        let done = (): void => undefined;
        const settled = new Promise<void>((resolve) => {
          done = resolve;
        });
        const good = (envelope: unknown): void => {
          polite.push(envelope);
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
        host.onEnvelope(good);
        host.attach(good, 'rude', 0);
        await host.submit('rude', '干点活', 'workspace-write');
        // 等这一轮**真的收场**。`setImmediate` 一次只是让出一拍，
        // 帧还在路上时断言就已经跑完了——那不是等待。
        await settled;

        // 预算没归还，这个会话之后提交什么都只会排队。
        expect(host.runBudget.full).toBe(false);
        /*
         * **只数帧**。状态信封是广播的、且那个坏监听器对它不抛，
         * 把它们算进来这条断言就永远绿——它测的将不再是隔离。
         *
         * 坏的那个先注册：没有隔离的话它一抛就打断整个广播循环，
         * 后注册的这个一帧都收不到。
         */
        const frames = polite.filter((one) => (one as { type?: string }).type === 'frame');
        expect(frames.length).toBeGreaterThan(0);
      },
      { transport: sayingTransport('好') },
    );
  });
});
