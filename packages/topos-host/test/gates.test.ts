import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { createRequestHub } from '@/request-hub.js';
import { createDesktopBoundary } from '@/boundary.js';
import { createRunBudget, createSubprocessBudget } from '@/budget.js';
import { dispatchControl } from '@/control.js';
import {
  decodeInnerClientFrame,
  decodeInnerServerFrame,
  encodeEnvelope,
  encodeInnerFrame,
  frameEnvelope,
  parseEnvelope,
  statusEnvelope,
} from '@/envelope.js';
import { HostError, isHostError } from '@/errors.js';
import { retrieveHasUrlField } from '@/library-rpc.js';
import { boundAddresses } from '@/listen.js';
import { tokensEqual } from '@/token.js';
import { TOOLS_PRE_EXECUTE } from '@topos/core';
import { createServerJournal } from '@topos/core/protocol';
import { busyResult, isReadTool, pathOfInput } from '@/write-lock.js';

import { openWorkspace, provisionModel, withHost } from './support.js';

describe('边界与预算', () => {
  it('真 driver 注入边界表与审批通道，缺省路径不是 unavailable', () => {
    const source = readFileSync(
      path.join(path.dirname(fileURLToPath(import.meta.url)), '../src/run-driver.ts'),
      'utf8',
    );
    expect([
      source.includes('createDesktopBoundary'),
      source.includes('permission:'),
      source.includes("decision: 'unavailable'"),
    ]).toEqual([true, true, false]);
  });

  it('桌面边界表拦工作区外写与批量删除', () => {
    const resolver = {
      realpath: (target: string) => target,
      readlink: () => {
        throw new Error('not a link');
      },
    };
    const guard = createDesktopBoundary({
      agentHome: '/tmp/topos-home/.topos',
      homedir: '/tmp/topos-home',
      resolver,
      workspaceRoot: '/tmp/topos-ws',
    });
    expect(
      guard({ toolName: 'Write', input: { path: '/tmp/outside/file.txt' }, callId: 'c1' }),
    ).toMatchObject({ kind: 'path.outside' });
    expect(
      guard({ toolName: 'Read', input: { path: '/tmp/outside/file.txt' }, callId: 'c2' }),
    ).toBeUndefined();
    expect(guard({ toolName: 'Bash', input: { command: 'rm -rf .' }, callId: 'c3' })).toMatchObject(
      {
        kind: 'delete.bulk',
      },
    );
    expect(guard({ toolName: 'Write', input: 'nope', callId: 'c4' })).toBeUndefined();
    expect(
      guard({ toolName: 'Bash', input: { command: 'echo hi' }, callId: 'c5' }),
    ).toBeUndefined();
  });

  /**
   * 这一条从前测的是 `RunBudget.wait()`——一个**零生产调用者**的方法。它一直绿着，
   * 而"预算腾出来之后该轮到谁"这件事在产线上根本没人做：被预算挡住的会话永远停在
   * 「排队中」。那对 `waiters` / `wait()` 现在换成了 `onRelease`，唯一的订阅方是宿主
   * （`run-queue.ts`），判据也跟着换成**每腾出一格通知一次、退订之后不再通知**。
   */
  it('子进程预算，以及「腾出一格」通知得到订阅方', () => {
    const sub = createSubprocessBudget(1);
    expect([sub.tryEnter(), sub.full, sub.tryEnter()]).toEqual([true, true, false]);
    sub.leave();
    expect(sub.full).toBe(false);

    const runs = createRunBudget(2);
    const beats: number[] = [];
    const stop = runs.onRelease(() => beats.push(runs.active));
    const reserved = runs.reserve();
    expect([reserved !== undefined, runs.acquire(reserved), runs.acquire(), runs.full]).toEqual([
      true,
      true,
      true,
      true,
    ]);
    runs.release();
    runs.release();
    stop();
    runs.acquire();
    runs.release();

    // 两次释放各通知一次，且通知时读到的已经是**还完之后**的占用数；
    // 退订之后那一次一个字都不该再来。
    expect(beats).toEqual([1, 0]);
  });

  it('一轮只能取消自己的预算预留，不能误还另一轮的格子', () => {
    const runs = createRunBudget(2);
    const first = runs.reserve();
    const second = runs.reserve();
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    if (first === undefined || second === undefined) {
      return;
    }

    expect(runs.acquire(first)).toBe(true);
    expect(runs.cancelReservation(first)).toBe(false);
    expect([runs.active, runs.full]).toEqual([1, true]);
    expect(runs.cancelReservation(second)).toBe(true);
    expect([runs.active, runs.full]).toEqual([1, false]);
    expect(runs.release(first)).toBe(true);
  });
});

describe('信封与写锁辅助', () => {
  it('解析并编码信封与内层帧', () => {
    expect(parseEnvelope({ type: 'attach', sessionId: 's' })).toEqual({
      type: 'attach',
      sessionId: 's',
    });
    expect(parseEnvelope({ type: 'status', sessionId: 's', phase: 'idle' })).toMatchObject({
      type: 'status',
    });
    expect(statusEnvelope('s', 'running').type).toBe('status');
    expect(decodeInnerClientFrame('not-a-frame').ok).toBe(false);
    expect(parseEnvelope({ type: 'detach', sessionId: 's' }).type).toBe('detach');
    expect(statusEnvelope('s', 'idle', 'x')).toMatchObject({ type: 'status', reason: 'x' });
    expect(JSON.parse(encodeEnvelope(frameEnvelope('s', { seq: 1 })))).toMatchObject({
      type: 'frame',
    });
    const journal = createServerJournal({ runId: 'r1', now: () => 1 });
    const frame = journal.event({ type: 'notice', level: 'info', code: 'n', message: 'm' });
    expect(decodeInnerServerFrame(encodeInnerFrame(frame)).ok).toBe(true);
    expect(() => parseEnvelope(null)).toThrow(/对象/);
    expect(() => parseEnvelope({ type: 'nope' })).toThrow(/信封/);
  });

  it('写锁辅助函数与取回契约探测', () => {
    expect(pathOfInput({ path: '/tmp/a' })).toBe('/tmp/a');
    expect(pathOfInput('x')).toBeUndefined();
    expect([isReadTool('Read'), isReadTool('Write')]).toEqual([true, false]);
    expect(busyResult('/tmp/a').code).toBe('invalid-input');
    expect(retrieveHasUrlField({ bytes: 'YQ==' })).toBe(false);
    expect(retrieveHasUrlField({ url: 'http://127.0.0.1/x' })).toBe(true);
    expect(isHostError(new HostError('X', 'm', { cause: new Error('c') }))).toBe(true);
    expect(isHostError({})).toBe(false);
    expect(tokensEqual('abc', 'ab')).toBe(false);
    expect(tokensEqual('abc', undefined)).toBe(false);
  });
});

describe('审批归属与闸门接线', () => {
  it('应答必须对上 sessionId', async () => {
    const hub = createRequestHub();
    const pending = hub.parkPermission('a', 'ap1', {
      type: 'permission',
      violation: { kind: 'path.outside', path: '/x', workspaceRoot: '/w', access: 'write' },
    });
    expect(hub.answer('b', 'ap1', { type: 'permission', decision: 'allowed-once' })).toEqual(false);
    expect(hub.list('a').length).toBe(1);
    expect(hub.answer('a', 'ap1', { type: 'permission', decision: 'rejected' })).toBe(true);
    await expect(pending).resolves.toMatchObject({ decision: 'rejected', approvalId: 'ap1' });
  });

  it('TOOLS_PRE_EXECUTE 接到写锁与子进程配额', async () => {
    await withHost(
      async (host) => {
        await provisionModel(host);
        await openWorkspace(host);
        await host.createSession('s1', 'w1');
        host.sessions.setPhase('s1', 'running', { runId: 'run-1', lastSeq: 0 });
        const payload = {
          runId: 'run-1',
          call: { callId: 'c1', name: 'Bash' },
          input: { command: 'true' },
        };
        const quota = await host.process.registry.events.run(
          TOOLS_PRE_EXECUTE,
          payload,
          async () => ({
            kind: 'proceed' as const,
          }),
        );
        expect(quota).toMatchObject({ kind: 'substitute' });
      },
      { maxSubprocesses: 0 },
    );
  });

  it('闸门按 realpath 串会话写锁，Read 放行，releaseAll 清掉', async () => {
    await withHost(async (host) => {
      await provisionModel(host);
      await openWorkspace(host);
      await host.createSession('s1', 'w1');
      await host.createSession('s2', 'w1');
      host.sessions.setPhase('s1', 'running', { runId: 'r1', lastSeq: 0 });
      host.sessions.setPhase('s2', 'running', { runId: 'r2', lastSeq: 0 });
      const payload = (runId: string, name: string) => ({
        runId,
        call: { callId: 'c', name },
        input: { path: '/var/tmp/topos-gate-lock' },
      });
      const first = await host.process.registry.events.run(
        TOOLS_PRE_EXECUTE,
        payload('r1', 'Write'),
        async () => ({
          kind: 'proceed' as const,
        }),
      );
      const read = await host.process.registry.events.run(
        TOOLS_PRE_EXECUTE,
        payload('r2', 'Read'),
        async () => ({
          kind: 'proceed' as const,
        }),
      );
      const second = await host.process.registry.events.run(
        TOOLS_PRE_EXECUTE,
        payload('r2', 'Write'),
        async () => ({
          kind: 'proceed' as const,
        }),
      );
      expect([first.kind, read.kind, second.kind]).toEqual(['proceed', 'proceed', 'substitute']);
      host.writeLocks.release('s1', '/var/tmp/topos-gate-lock');
      host.writeLocks.releaseAll('s1');
      expect(host.writeLocks.ownerOf('/var/tmp/topos-gate-lock')).toBeUndefined();
      expect(() => host.sessions.require('missing')).toThrow(/不存在/);
      host.sessions.interrupt('missing', '用例掐的');
      host.sessions.rememberFrame('s1', 9, { kind: 'event' });
    });
  });

  it('控制面未知方法与非法 JSON-RPC 失败', async () => {
    await withHost(async (host) => {
      const unknown = await dispatchControl(host, { jsonrpc: '2.0', id: 1, method: 'nope' });
      const invalid = await dispatchControl(host, {
        jsonrpc: '1.0',
        id: 1,
        method: 'workspace.list',
      });
      const badParams = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 3,
        method: 'workspace.create',
        params: [],
      });
      const noWs = await dispatchControl(host, { jsonrpc: '2.0', id: 4, method: 'skill.list' });
      const emptyMethod = await dispatchControl(host, { jsonrpc: '2.0', id: 5, method: '   ' });
      const legacyAutomation = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 6,
        method: 'automation.list',
      });
      const legacyDiagnostics = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 7,
        method: 'diagnostics.targets',
      });
      const listed = await dispatchControl(host, { jsonrpc: '2.0', id: 2, method: 'session.list' });
      expect([
        'error' in unknown,
        'error' in invalid,
        'error' in badParams,
        'error' in noWs,
        'error' in emptyMethod,
        'error' in legacyAutomation,
        'error' in legacyDiagnostics,
        'result' in listed,
      ]).toEqual([true, true, true, true, true, true, true, true]);
    });
  });
});

describe('boundAddresses', () => {
  it('未监听时为空，回环监听给出地址', async () => {
    expect(boundAddresses(createServer())).toEqual([]);
    const server = createServer();
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', resolve);
    });
    expect(boundAddresses(server)[0] === '127.0.0.1' || boundAddresses(server)[0] === '::1').toBe(
      true,
    );
    await new Promise<void>((resolve, reject) => {
      server.close((error) => {
        if (error) {
          reject(error);
          return;
        }
        resolve();
      });
    });
  });
});
