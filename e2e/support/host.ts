import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ModelTransport, TransportRequest } from '@topos/core';
import { ToposHost, type AgentEnvelope } from '@topos/host';

export const workspaceId = 'bdd-workspace';
export const sessionId = 'bdd-session';

export function tempRoot() {
  return mkdtemp(path.join(tmpdir(), 'topos-bdd-'));
}

export function removeRoot(root: string) {
  return rm(root, { recursive: true, force: true, maxRetries: 10 });
}

export function model(mode: 'reply' | 'wait' | 'fail', reached?: () => void) {
  const requests: TransportRequest[] = [];
  const transport: ModelTransport = {
    id: 'bdd-model',
    async *stream(request, { signal }) {
      requests.push(request);
      if (mode === 'fail') {
        throw new Error('受控模型错误');
      }
      yield { type: 'message_start', messageId: `bdd-${requests.length}` };
      if (mode === 'wait') {
        if (!signal) {
          throw new Error('运行未提供取消信号');
        }
        await new Promise<void>((resolve) => {
          if (signal.aborted) {
            resolve();
          } else {
            signal.addEventListener('abort', () => resolve(), { once: true });
          }
          reached?.();
        });
        throw new Error('受控模型已停止');
      }
      yield { type: 'text_delta', text: '已收到输入' };
      yield { type: 'stop', reason: 'end_turn' };
      yield {
        type: 'usage',
        usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
      };
    },
  };
  return { transport, requests };
}

export function openHost(home: string, transport: ModelTransport) {
  return new ToposHost({ home, homedir: home, env: {}, transport });
}

export async function prepareSession(host: ToposHost) {
  await host.createWorkspace(workspaceId, workspaceId);
  await host.upsertModel(
    {
      id: 'bdd',
      displayName: '验收模型',
      baseUrl: 'http://127.0.0.1:9',
      model: 'bdd',
      fillUsage: [],
    },
    'test-key',
  );
  await host.selectModel('bdd');
  await host.createSession(sessionId, workspaceId);
}

export type Status = Extract<AgentEnvelope, { type: 'status' }>;

export async function observeRun(
  host: ToposHost,
  text: string,
  options: { attach?: boolean } = {},
) {
  let running = false;
  let userFrameId: string | undefined;
  const { promise, resolve } = Promise.withResolvers<Status>();
  const listener = (message: AgentEnvelope) => {
    if (!('sessionId' in message) || message.sessionId !== sessionId) {
      return;
    }
    if (
      message.type === 'frame' &&
      typeof message.frame === 'object' &&
      message.frame !== null &&
      'runId' in message.frame &&
      typeof message.frame.runId === 'string' &&
      message.frame.runId.startsWith('user-')
    ) {
      userFrameId = message.frame.runId;
    }
    if (message.type !== 'status') {
      return;
    }
    if (message.phase === 'running') {
      running = true;
    }
    if (running && message.phase === 'idle') {
      resolve(message);
    }
  };
  const unsubscribe = host.onEnvelope(listener);
  try {
    if (options.attach !== false) {
      await host.attach(listener, sessionId, 0);
    }
    await host.submit(sessionId, text, 'workspace-write');
    return { status: await promise, userFrameId };
  } finally {
    unsubscribe();
  }
}
