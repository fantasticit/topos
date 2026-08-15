/**
 * 持续会话的替身：**真传输、真服务端、脚本化运行体**。
 *
 * 替掉的只有"会话侧"（不必起真运行时与真端点），协议链一段没少——每一轮连接都是
 * 真的同进程传输对，帧真的被编码成一行文本再解回来。打桩打到传输层，
 * "帧结构对不对"这类问题就永远测不出来。
 *
 * 它同时充当**释放责任的记账处**：连接关没关，只有在这里看得见。
 */
import type { RunConnection } from '@/commands/run.js';
import { serveRun, type RunBody } from '@/commands/serve.js';
import type { ReadLine, ReplLedger, ReplSession, TurnSpec } from '@/repl/types.js';
import { createInProcessTransportPair } from '@/transport/inproc.js';
import type { ClientTransport } from '@/transport/types.js';

export const FAKE_USAGE = {
  inputTokens: 3,
  outputTokens: 4,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  turns: 1,
  wallMs: 7,
};

/** 按脚本喂输入，喂完即输入结束（EOF）。 */
export function scriptedReader(lines: readonly string[]): ReadLine {
  let cursor = 0;
  return async () => {
    const line = lines[cursor];
    cursor += 1;
    return line;
  };
}

/** 一个只报结局的运行体。 */
export const finisherBody: RunBody = async () => ({ status: 'ok', usage: FAKE_USAGE });

export interface FakeReplSession extends ReplSession {
  /** 每一轮真正交给运行侧的那句话，按序。斜杠命令一句都不该出现在里面。 */
  readonly prompts: readonly string[];
  /** 关掉的连接数。**必须与轮数相等**——没关掉的那一轮就是漏掉的那一轮。 */
  readonly closed: number;
  readonly renewals: number;
  readonly disposals: number;
}

export function fakeReplSession(body: RunBody = finisherBody): FakeReplSession {
  const prompts: string[] = [];
  let closed = 0;
  let renewals = 0;
  let disposals = 0;
  let sessionId = 'sess-fake';
  let modelName = 'model-a';
  let workspaceId = 'ws-a';

  return {
    prompts,
    get closed(): number {
      return closed;
    },
    get renewals(): number {
      return renewals;
    },
    get disposals(): number {
      return disposals;
    },
    get sessionId(): string {
      return sessionId;
    },
    get workspaceId(): string {
      return workspaceId;
    },
    get modelName(): string {
      return modelName;
    },
    get ledger(): ReplLedger {
      return {
        runsOpened: prompts.length,
        runsReleased: closed,
        sessionsOpened: renewals + 1,
        workspacesOpened: 1,
      };
    },
    beginTurn(spec: TurnSpec): Promise<RunConnection> {
      prompts.push(spec.prompt);
      const pair = createInProcessTransportPair();
      const finished = serveRun({ server: pair.server, runId: spec.runId, body });
      const client: ClientTransport = {
        send: (frame) => pair.client.send(frame),
        onServerFrame: (listener) => pair.client.onServerFrame(listener),
        onDecodeFailure: (listener) => pair.client.onDecodeFailure(listener),
        onClose: (listener) => pair.client.onClose(listener),
        get closed(): boolean {
          return pair.client.closed;
        },
        close: async (): Promise<void> => {
          closed += 1;
          await pair.client.close();
        },
      };
      return Promise.resolve({ client, finished });
    },
    renew(): string {
      renewals += 1;
      sessionId = `sess-fake-${renewals}`;
      return sessionId;
    },
    useModel(next: string): void {
      modelName = next;
    },
    listWorkspaces: () => Promise.resolve(['ws-a', 'ws-b']),
    useWorkspace: async (next: string): Promise<void> => {
      workspaceId = next;
    },
    dispose: (): void => {
      disposals += 1;
    },
  };
}
