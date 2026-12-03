/**
 * 主模型档案的输入模态一路接到 `Read`：档案收图，`Read` 读到的图片随下一次请求发出；
 * 档案只收文本，`Read` 照旧按二进制失败，请求里没有图。
 *
 * 判据落在**传输层收到的请求**上（`inlineMedia`），那是模型真正看到的那一份。
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';

import { afterEach, describe, expect, it } from 'vitest';

import { ToposHost } from '@/host.js';
import { submitFrom } from '@/session-submit-rpc.js';

import { openWorkspace } from './support.js';

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00]);

/** 第一次调用让模型读 shot.png，之后直接收尾。 */
function readingTransport(): ModelTransport & { readonly requests: TransportRequest[] } {
  const requests: TransportRequest[] = [];
  return {
    id: 'reading',
    requests,
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      requests.push(request);
      yield { type: 'message_start', messageId: `m${String(requests.length)}` };
      if (requests.length === 1) {
        yield { type: 'tool_call_start', callId: 'c1', name: 'Read' };
        yield {
          type: 'tool_call_input_delta',
          callId: 'c1',
          partialJson: JSON.stringify({ path: 'shot.png' }),
        };
        yield { type: 'tool_call_end', callId: 'c1' };
        yield { type: 'stop', reason: 'tool_use' };
      } else {
        yield { type: 'text_delta', text: '好' };
        yield { type: 'stop', reason: 'end_turn' };
      }
      yield { type: 'usage', usage: USAGE };
    },
  };
}

function settledOf(host: ToposHost, sessionId: string): Promise<void> {
  let started = false;
  return new Promise<void>((resolve) => {
    const stop = host.onEnvelope((envelope) => {
      const status = envelope as { type?: string; sessionId?: string; phase?: string };
      if (status.type !== 'status' || status.sessionId !== sessionId) {
        return;
      }
      if (status.phase === 'running') {
        started = true;
      } else if (status.phase === 'idle' && started) {
        stop();
        resolve();
      }
    });
  });
}

async function runWith(
  modalities: readonly ('text' | 'image')[],
  attached = false,
  queued = false,
): Promise<readonly TransportRequest[]> {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-read-image-'));
  dirs.push(home);
  const transport = readingTransport();
  const host = new ToposHost({ home, homedir: home, env: {}, transport, maxConcurrentRuns: 1 });
  try {
    await openWorkspace(host);
    await host.upsertModel(
      { id: 'p0', displayName: '渠道', baseUrl: 'http://127.0.0.1:9', model: 'm0', fillUsage: [] },
      'sk-0',
    );
    await host.upsertModel(
      {
        id: 'p1',
        channelId: 'legacy-p0',
        displayName: '主模型',
        remoteModelId: 'm1',
        purpose: 'chat',
        inputModalities: modalities,
        outputModalities: ['text'],
        defaults: { purpose: 'chat' },
        fillUsage: [],
      },
      undefined,
    );
    await host.createSession('s1', 'w1');
    const root = (await host.workspaceOf('w1')).scope.root;
    await mkdir(root, { recursive: true });
    await writeFile(path.join(root, 'shot.png'), PNG);

    const settled = settledOf(host, 's1');
    if (attached) {
      await mkdir(path.join(root, 'uploads'), { recursive: true });
      const file = path.join(root, 'uploads', 'shot.png');
      await writeFile(file, PNG);
      const hold = queued ? host.runBudget.reserve() : undefined;
      await submitFrom(
        host,
        {
          sessionId: 's1',
          text: '看一下 uploads/shot.png',
          modelProfileId: 'p1',
          imageAttachmentPaths: ['uploads/shot.png'],
        },
        'workspace-write',
      );
      if (hold !== undefined) {
        expect(host.sessions.require('s1').phase).toBe('queued');
        await writeFile(file, Buffer.concat([PNG, Buffer.from([0xff])]));
        host.runBudget.cancelReservation(hold);
      }
    } else {
      await host.submit('s1', '看一下 shot.png', 'workspace-write', 'p1');
    }
    await settled;
    return transport.requests;
  } finally {
    await host.dispose();
  }
}

describe('主模型输入模态接到 Read', () => {
  it('原生图片附件随首个模型请求发送', async () => {
    const requests = await runWith(['text', 'image'], true);

    expect(Object.values(requests[0]?.inlineMedia ?? {})).toEqual([
      { mediaType: 'image/png', base64: Buffer.from(PNG).toString('base64') },
    ]);
  });

  it('排队后替换源文件不会改变首个请求里的已提交图片', async () => {
    const requests = await runWith(['text', 'image'], true, true);
    expect(Object.values(requests[0]?.inlineMedia ?? {}).map((item) => item.base64)).toEqual([
      Buffer.from(PNG).toString('base64'),
    ]);
  });

  it('纯文本模型缺少可用工具时拒绝图片输入', async () => {
    await expect(runWith(['text'], true)).rejects.toMatchObject({
      code: 'IMAGE_INPUT_UNAVAILABLE',
    });
  });

  it('档案收图：第二次请求带着这张图的字节', async () => {
    const requests = await runWith(['text', 'image']);

    expect(requests).toHaveLength(2);
    const media = Object.values(requests[1]?.inlineMedia ?? {});
    expect(media.map((one) => one.base64)).toEqual([Buffer.from(PNG).toString('base64')]);
  });

  it('档案只收文本：请求里没有图', async () => {
    const requests = await runWith(['text']);

    expect(requests).toHaveLength(2);
    expect(requests[1]?.inlineMedia).toBeUndefined();
  });
});
