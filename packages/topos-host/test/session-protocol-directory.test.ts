/**
 * **桌面宿主这个组合根与命令行用同一条判据找会话**（design §23.3）。
 *
 * 协议 v2 的会话写在 `<ws>/sessions-v2/`，v1 的 `<ws>/sessions/` 留在盘上但不再被
 * 列出、读取或写入。判据只有 core 布局那一处（`SESSIONS_DIRNAME`），这里守宿主没有
 * 另抄一份路径：插件目录为空时真跑一轮，字节落进新目录、列表里有它；旧目录里的会话
 * 不出现在列表里，按它的标识回放也拿不到旧内容。
 */
import { access, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { SESSIONS_DIRNAME } from '@topos/core';
import type { ModelStreamChunk, ModelTransport } from '@topos/core';
import { describe, expect, it } from 'vitest';

import { ToposHost } from '@/host.js';

import { openWorkspace, provisionModel, withHost } from './support.js';

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

function answering(text: string): ModelTransport {
  return {
    id: 'answering',
    async *stream(): AsyncIterable<ModelStreamChunk> {
      yield { type: 'message_start', messageId: 'm1' };
      yield { type: 'text_delta', text };
      yield { type: 'stop', reason: 'end_turn' };
      yield { type: 'usage', usage: USAGE };
    },
  };
}

/** 跑一轮并等到它真的跑完：attach 自己先发的那条 idle 不算。 */
async function runOnce(host: ToposHost, sessionId: string): Promise<void> {
  let started = false;
  let done = (): void => undefined;
  const settled = new Promise<void>((resolve) => {
    done = resolve;
  });
  const listener = (envelope: unknown): void => {
    const body = envelope as { type?: string; phase?: string };
    if (body.type !== 'status') {
      return;
    }
    if (body.phase === 'running') {
      started = true;
    } else if (body.phase === 'idle' && started) {
      done();
    }
  };
  const stop = host.onEnvelope(listener);
  host.attach(listener, sessionId, 0);
  await host.submit(sessionId, '你好', 'workspace-write');
  await settled;
  stop();
}

async function plantLegacySession(host: ToposHost, sessionId: string): Promise<void> {
  const workspace = await host.workspaceOf('w1');
  const dir = path.join(workspace.scope.paths.dir, 'sessions', sessionId);
  await mkdir(dir, { recursive: true });
  await writeFile(
    path.join(dir, 'events-00000.jsonl'),
    `${JSON.stringify({ seq: 1, value: { type: 'user.message', text: '旧会话里说的话' } })}\n`,
  );
}

describe('宿主的会话目录', () => {
  it('插件目录为空时会话照常跑完，字节落进 v2 目录且列得出来', async () => {
    await withHost(
      async (host) => {
        await openWorkspace(host);
        await provisionModel(host);
        await host.createSession('s-new', 'w1');
        await runOnce(host, 's-new');

        const workspace = await host.workspaceOf('w1');
        const segment = path.join(
          workspace.scope.paths.dir,
          SESSIONS_DIRNAME,
          's-new',
          'events-00000.jsonl',
        );
        await expect(access(segment)).resolves.toBeUndefined();
        const listed = await host.listSessions('w1');
        expect(listed.map((one) => one.sessionId)).toContain('s-new');
      },
      { transport: answering('收到'), pluginCatalog: [] },
    );
  });

  it('旧目录里的会话不在列表里，按它的标识回放拿不到旧内容', async () => {
    await withHost(
      async (host) => {
        await openWorkspace(host);
        await plantLegacySession(host, 's-old');

        const listed = await host.listSessions('w1');
        expect(listed.map((one) => one.sessionId)).not.toContain('s-old');

        const seen: unknown[] = [];
        await host.replayHistory((envelope) => seen.push(envelope), 's-old');
        expect(JSON.stringify(seen)).not.toContain('旧会话里说的话');
      },
      { pluginCatalog: [] },
    );
  });
});
