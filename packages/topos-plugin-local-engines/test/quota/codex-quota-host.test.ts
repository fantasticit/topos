/**
 * P2-9 接线：Codex 额度跑在常驻宿主（P2-6）上。
 *
 *  - 该用户已有可用常驻进程时，额度在**它上面**读，不另起进程；不带 `threadId` 的
 *    `account/rateLimits/updated`（`ServerNotification.json`:6773）由宿主交给额度，稀疏合并；
 *    产生快照的那一代退役后转「尚未更新」。
 *  - 没有常驻进程时起一次**只读额度**的 `app-server`（主目录、握手后只发两条账号读取、读完即停），
 *    与 Claude 探测同一条 ≥60 秒限频。
 *  - 回放真实录制 `codex-multi-1796132811214.jsonl`：录制里第 94 行起的更新通知（不带 `threadId`）
 *    经宿主路由进额度。
 *
 * 线协议用假 app-server（`fake-codex-app-server.ts`）；时钟注入，不睡眠；不断言文案。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import type { ProviderTurn } from '@/ports.js';
import { CodexHosts } from '@/providers/codex-thread.js';
import { record } from '@/providers/shared.js';
import { CODEX_QUOTA_MIN_INTERVAL_MS, CodexQuota } from '@/quota/codex-quota.js';
import { createExternalEngineQuotas } from '@/quota/engine-quotas.js';
import {
  fakeAppServer,
  replayAppServer,
  type ClientMessage,
  type FakeCodexProcess,
} from '@test/fixtures/engine/fake-codex-app-server.js';
import { loadRecording } from '@test/fixtures/engine/recording.js';

const CATALOG = '4e6abaff0e2b679a2690335ca48aaad6e48471904cfc7b44189722d201349e6f';
const MULTI = 'd3f40a4823d3fcb185e5db3b7c05d7795bced213aa78878e09bb0e3e94c74d18';
const recordedRead = record(
  record(
    loadRecording('codex-catalog-1796131557528.jsonl', CATALOG).find((line) => line.line === 9)!
      .data,
  ).result,
);
const RESETS_AT = 1796291405 * 1000;
const T0 = RESETS_AT - 3 * 24 * 3600_000;
const WEEK = 10080;

function clock(start = T0) {
  let now = start;
  return {
    now: () => now,
    advance(ms: number) {
      now += ms;
    },
  };
}

function reply(process: FakeCodexProcess, message: ClientMessage, result: unknown): void {
  process.launch.stdout(
    new TextEncoder().encode(`${JSON.stringify({ id: message.id, result })}\n`),
  );
}

/** 假 app-server 外加两条账号读取：登录方式与限额都可由用例给定。 */
function accountServer(account: unknown = { type: 'chatgpt', email: null, planType: 'plus' }) {
  return fakeAppServer({
    onRequest(process, message) {
      if (message.method === 'account/read') {
        reply(process, message, { account, requiresOpenaiAuth: true });
        return true;
      }
      if (message.method === 'account/rateLimits/read') {
        reply(process, message, recordedRead);
        return true;
      }
      return false;
    },
  });
}

function turnOf(cwd: string, key: string): ProviderTurn {
  return {
    // 档案写了思考档位：不读模型目录。
    profile: {
      id: 'engine:codex',
      name: 'Codex',
      provider: 'codex',
      command: 'codex',
      enabled: true,
      effort: 'low',
    },
    cwd,
    prompt: '只回复 ok',
    sessionKey: key,
    access: { level: 'workspace-write' },
    signal: new AbortController().signal,
    async emit() {},
  };
}

function methods(process: FakeCodexProcess): (string | undefined)[] {
  return process.requests.map((one) => one.method);
}

/** 组合根同样的结线：额度先建，宿主拿它当账号观察口；读额度时问宿主。 */
function wired(server: ReturnType<typeof fakeAppServer>, home: string, time = clock()) {
  const quotas = createExternalEngineQuotas({
    supervisor: server,
    env: {},
    home,
    now: time.now,
    // 读的时候宿主早已建好：两者互相引用，只能经闭包延后取。
    codexHosts: { onReadyHost: (read) => hosts.onReadyHost(read) },
  });
  const hosts = new CodexHosts({ supervisor: server, env: {}, account: quotas.codexAccount });
  return { quotas, hosts, time };
}

describe('有常驻进程：在它上面读，更新通知合并，退役转尚未更新', () => {
  it('同一进程读两条账号请求；通知不发请求即生效；进程退出后转尚未更新且 60 秒内不另起进程', async () => {
    const server = accountServer();
    const { quotas, hosts, time } = wired(server, '/home');
    try {
      expect((await hosts.run(turnOf('/ws/a', 'a'))).status).toBe('completed');
      const [quota] = await quotas.read('codex');
      expect(quota).toMatchObject({ sourceId: 'openai', state: 'available', remainingPercent: 1 });
      expect(server.processes).toHaveLength(1);
      const resident = server.processes[0]!;
      expect(methods(resident).slice(-2)).toEqual(['account/read', 'account/rateLimits/read']);

      time.advance(1000);
      resident.notify('account/rateLimits/updated', {
        rateLimits: { primary: { usedPercent: 60, windowDurationMins: WEEK } },
      });
      await expect(quotas.read('codex')).resolves.toEqual([
        {
          sourceId: 'openai',
          state: 'available',
          window: 'week',
          remainingPercent: 40,
          resetsAt: RESETS_AT,
          capturedAt: T0 + 1000,
        },
      ]);
      expect(server.requestsOf('account/rateLimits/read')).toHaveLength(1);

      resident.exit(1);
      await Promise.resolve();
      await expect(quotas.read('codex')).resolves.toMatchObject([{ state: 'stale' }]);
      expect(server.processes).toHaveLength(1);
    } finally {
      await hosts.dispose();
    }
  });
});

describe('没有常驻进程：只读额度的一次性进程', () => {
  it('在主目录起 app-server，握手后只发两条账号读取，读完即停；60 秒内不再起', async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'topos-codex-quota-'));
    const server = accountServer();
    const { quotas, hosts, time } = wired(server, home);
    try {
      await expect(quotas.read('codex')).resolves.toMatchObject([
        { state: 'available', remainingPercent: 1, resetsAt: RESETS_AT },
      ]);
      expect(server.processes).toHaveLength(1);
      const probe = server.processes[0]!;
      expect([probe.launch.command, probe.launch.args, probe.launch.cwd]).toEqual([
        'codex',
        ['app-server'],
        home,
      ]);
      expect(methods(probe)).toEqual([
        'initialize',
        'initialized',
        'account/read',
        'account/rateLimits/read',
      ]);
      expect(probe.stops).toBe(1);

      time.advance(CODEX_QUOTA_MIN_INTERVAL_MS - 1);
      await quotas.read('codex');
      expect(server.processes).toHaveLength(1);
      time.advance(1);
      await quotas.read('codex');
      expect(server.processes).toHaveLength(2);
    } finally {
      await hosts.dispose();
      await rm(home, { recursive: true, force: true });
    }
  });

  it('API 密钥登录：不提供订阅额度，不读限额', async () => {
    const server = accountServer({ type: 'apiKey' });
    const { quotas, hosts } = wired(server, '/home');
    try {
      await expect(quotas.read('codex')).resolves.toMatchObject([{ state: 'not-subscription' }]);
      expect(server.requestsOf('account/rateLimits/read')).toHaveLength(0);
    } finally {
      await hosts.dispose();
    }
  });

  it('平台拒绝启动：暂不可用', async () => {
    const server = fakeAppServer({ launchError: new Error('拒绝') });
    const { quotas, hosts } = wired(server, '/home');
    await expect(quotas.read('codex')).resolves.toEqual([
      { sourceId: 'openai', state: 'unavailable' },
    ]);
    await hosts.dispose();
  });
});

describe('录制回放：真实更新通知经宿主进额度', () => {
  it('codex-multi 第 94 行起的不带 threadId 的通知把周已用合并为 100', async () => {
    const lines = loadRecording('codex-multi-1796132811214.jsonl', MULTI);
    const notices = lines.filter(
      (line) => record(line.data).method === 'account/rateLimits/updated',
    );
    expect(notices.length).toBeGreaterThan(0);
    expect(notices.every((line) => record(record(line.data).params).threadId === undefined)).toBe(
      true,
    );

    const time = clock();
    // 两份录制的 `limitId` 各自脱敏成匿名标识，跨录制不可比：底稿去掉它，只按窗口合并。
    const base = { ...record(recordedRead.rateLimits), limitId: null };
    const quota = new CodexQuota({
      sourceId: 'openai',
      now: time.now,
      read: async () => ({ reading: { subscribed: true, rateLimits: base } }),
    });
    await expect(quota.snapshot()).resolves.toMatchObject({ remainingPercent: 1 });
    time.advance(1000);

    const server = replayAppServer(lines);
    const hosts = new CodexHosts({ supervisor: server, env: {}, account: quota });
    const runs = ['a', 'b', 'c'].map((key) => hosts.run(turnOf('/ws/shared', key)));
    await Promise.all(runs.slice(1));
    await expect(quota.snapshot()).resolves.toMatchObject({
      state: 'available',
      remainingPercent: 0,
      capturedAt: T0 + 1000,
    });
    await hosts.dispose();
    await runs[0];
  });
});
