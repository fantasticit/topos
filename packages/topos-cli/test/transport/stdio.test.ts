/**
 * 跨进程传输（tasks 2.3 Red / 2.4 Green / 2.5 进 CI）。
 *
 * 本文件真的会 `spawn` 一个 Node 进程。这一点是刻意的：**同进程默认会掩盖跨进程问题**，
 * 而掩盖的方式恰恰是"看起来都对"——对象引用、`undefined` 字段、循环结构，
 * 在内存里全都工作得好好的，到管道上才炸。用假管道测这条路径等于没测。
 *
 * 它跑在 `pnpm -F @topos/cli test` 里，也就跑在仓库根的 `pnpm run test` 里，
 * 因此**它进 CI 不需要额外配置**（tasks 2.5）。
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';
import type { ServerFrame } from '@topos/core/protocol';

import { createInProcessTransportPair } from '@/transport/inproc.js';
import { createStdioClientTransport } from '@/transport/stdio.js';
import type { StdioClientTransport } from '@/transport/stdio.js';

import { captureServerFrames, evaluateProbes, settle } from './codec-conformance.js';
import { FIXED_TS, SCRIPT_RUN_ID, framesOf } from './frame-scripts.js';
import type { ScriptName } from './frame-scripts.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const packageRoot = path.resolve(here, '../..');
const fixture = path.join(packageRoot, 'test/fixtures/stdio-runtime.ts');
const tsx = path.join(packageRoot, 'node_modules/.bin/tsx');

function spawnRuntime(script: ScriptName, stderr: string[]): StdioClientTransport {
  return createStdioClientTransport({
    command: tsx,
    args: [fixture, script],
    cwd: packageRoot,
    onStderr: (chunk) => stderr.push(chunk),
  });
}

/** 等到收满 `count` 帧或超时。轮询而不是固定 sleep：子进程启动耗时不可预测。 */
async function waitForFrames(
  frames: readonly ServerFrame[],
  count: number,
  timeoutMs = 20_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (frames.length < count && Date.now() < deadline) {
    await settle(1, 20);
  }
}

/** 同一份剧本走同进程一遍，得到"标准答案"。 */
async function throughInProcess(script: ScriptName): Promise<readonly ServerFrame[]> {
  const pair = createInProcessTransportPair();
  const seen = captureServerFrames(pair.client);
  for (const frame of framesOf(script)) {
    pair.server.send(frame);
  }
  await settle();
  return seen.frames;
}

describe('stdio 跨进程传输', () => {
  it('同一剧本经跨进程往返，帧结构与同进程逐字段一致（tasks 2.3）', async () => {
    const stderr: string[] = [];
    const client = spawnRuntime('scenario', stderr);
    const seen = captureServerFrames(client);
    const expected = await throughInProcess('scenario');

    await waitForFrames(seen.frames, expected.length);
    await client.close();

    // 深比对，不是"长度相等"或"包含关键字段"。两条传输若在任何一个字段上
    // 有出入——多一个 undefined、少一个 vMinor、ts 被重新盖过——这里立刻会红。
    expect(seen.frames).toEqual(expected);
    // 防空转：两边都是空数组也会 toEqual 通过，那等于什么都没测。
    expect(seen.frames).toHaveLength(framesOf('scenario').length);
    expect(stderr.join('')).toBe('');
  });

  it('剧本里的时间戳与运行标识原样过管道，没有被中途重写', async () => {
    const stderr: string[] = [];
    const client = spawnRuntime('scenario', stderr);
    const seen = captureServerFrames(client);
    await waitForFrames(seen.frames, framesOf('scenario').length);
    await client.close();

    expect(seen.frames.map((frame) => frame.ts)).toEqual(seen.frames.map(() => FIXED_TS));
    expect(new Set(seen.frames.map((frame) => frame.runId))).toEqual(new Set([SCRIPT_RUN_ID]));
  });

  it('跨进程同样通过编解码探针：逃生舱、版本闸、undefined 丢弃', async () => {
    const stderr: string[] = [];
    const client = spawnRuntime('probes', stderr);
    const seen = captureServerFrames(client);

    // 三帧里第二帧会被拒收，所以只等两帧 + 一次解码失败。
    const deadline = Date.now() + 20_000;
    while ((seen.frames.length < 2 || seen.failures.length < 1) && Date.now() < deadline) {
      await settle(1, 20);
    }
    await client.close();

    // 跨进程没有共享引用可言，因此不给 `sent`——那条探针在这里不适用。
    expect(evaluateProbes(seen)).toEqual([]);
  });

  it('客户端帧能到达子进程，且子进程解出的载荷与发出的一致（往返）', async () => {
    const stderr: string[] = [];
    const client = spawnRuntime('scenario', stderr);
    const seen = captureServerFrames(client);
    await waitForFrames(seen.frames, framesOf('scenario').length);

    client.send({
      v: 2,
      runId: SCRIPT_RUN_ID,
      seq: 1,
      ts: FIXED_TS,
      kind: 'reply',
      id: 'req-7',
      payload: { type: 'permission', decision: 'allowed-once' },
    });

    const echo = (): ServerFrame | undefined => seen.frames.find((frame) => frame.seq === 901);
    const deadline = Date.now() + 20_000;
    while (echo() === undefined && Date.now() < deadline) {
      await settle(1, 20);
    }
    await client.close();

    const frame = echo();
    expect(frame?.kind === 'event' ? frame.event : undefined).toEqual({
      type: 'notice',
      level: 'info',
      message: '已收到应答 req-7',
      code: 'permission',
    });
  });

  it('中止帧走同一条通道：子进程据它回一个 interrupted 的运行终态', async () => {
    const stderr: string[] = [];
    const client = spawnRuntime('scenario', stderr);
    const seen = captureServerFrames(client);
    await waitForFrames(seen.frames, framesOf('scenario').length);

    client.send({
      v: 2,
      runId: SCRIPT_RUN_ID,
      seq: 1,
      ts: FIXED_TS,
      kind: 'interrupt',
      reason: '用户按下了 Ctrl+C',
    });

    const final = (): ServerFrame | undefined => seen.frames.find((frame) => frame.seq === 999);
    const deadline = Date.now() + 20_000;
    while (final() === undefined && Date.now() < deadline) {
      await settle(1, 20);
    }
    await client.close();

    const frame = final();
    const event = frame?.kind === 'event' ? frame.event : undefined;
    expect(event?.type === 'run.finished' ? event.status : undefined).toBe('interrupted');
  });

  it('子进程随管道关闭而正常退出，退出码为 0', async () => {
    const stderr: string[] = [];
    const client = spawnRuntime('scenario', stderr);
    const seen = captureServerFrames(client);
    await waitForFrames(seen.frames, framesOf('scenario').length);

    expect(client.pid).toBeGreaterThan(0);
    await client.close();
    expect(await client.exited).toBe(0);
  });
});
