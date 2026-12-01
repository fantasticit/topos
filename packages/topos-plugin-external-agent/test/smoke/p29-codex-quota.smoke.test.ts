/**
 * **P2-9 真实冒烟：本机 Codex 订阅额度（读取、常驻进程上读、更新通知合并）。**
 *
 * 缺省跳过；会调用真实 Codex（两句极短回复），只在设了 `TOPOS_P29_CODEX_SMOKE=1` 时运行（命令与预期见
 * `openspec/changes/meyli-session-engines/slices/p2-9.md` §7）。只打印结构（状态、剩余、时刻），不落盘
 * 任何 CLI 原文。
 *
 *  1. 没有常驻进程：起一次只读额度的 `app-server`（主目录），读完即停。
 *  2. 在临时工作区跑一句：常驻进程起来后，再问额度（越过 60 秒限频）就在它上面读，不另起进程；两次读到的
 *     周剩余一致（相差不超过 1，期间那一句本身会消耗额度）。
 *  3. 再跑一句：期间 CLI 推来的 `account/rateLimits/updated` 合并进快照——采集时刻前移，而 60 秒限频内
 *     没有主动读取。
 */
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { createNodeProcessSupervisor } from '@/node/supervisor.js';
import type { ProcessSupervisor, ProviderResult } from '@/ports.js';
import { CodexHosts } from '@/providers/codex-thread.js';
import { CODEX_QUOTA_MIN_INTERVAL_MS } from '@/quota/codex-quota.js';
import { createExternalEngineQuotas } from '@/quota/engine-quotas.js';

const RUN = process.env.TOPOS_P29_CODEX_SMOKE === '1';

function environment(): Record<string, string> {
  return Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] => entry[1] !== undefined,
    ),
  );
}

describe.skipIf(!RUN || process.platform === 'win32')('P2-9 真实冒烟（本机 Codex 额度）', () => {
  it('探测读取、常驻进程上读、更新通知合并', async () => {
    const workspace = await realpath(await mkdtemp(path.join(tmpdir(), 'p29-')));
    const base = createNodeProcessSupervisor();
    const launches: { cwd: string; args: readonly string[] }[] = [];
    const supervisor: ProcessSupervisor = {
      launch(options) {
        launches.push({ cwd: options.cwd, args: options.args });
        return base.launch(options);
      },
      dispose: () => base.dispose(),
    };
    let offset = 0;
    const quotas = createExternalEngineQuotas({
      supervisor,
      env: environment(),
      home: homedir(),
      now: () => Date.now() + offset,
      codexHosts: { onReadyHost: (read) => hosts.onReadyHost(read) },
    });
    const hosts = new CodexHosts({ supervisor, env: environment(), account: quotas.codexAccount });
    const say = (): Promise<ProviderResult> =>
      hosts.run({
        profile: {
          id: 'engine:codex',
          name: 'Codex',
          provider: 'codex',
          command: 'codex',
          enabled: true,
        },
        cwd: workspace,
        prompt: 'Reply with the single word ok. Do not run any command.',
        sessionKey: 'p29',
        access: { level: 'read-only' },
        signal: new AbortController().signal,
        async emit() {},
      });
    try {
      const [probed] = await quotas.read('codex');
      console.info('探测', probed);
      expect(launches).toEqual([{ cwd: homedir(), args: ['app-server'] }]);
      expect(['available', 'not-subscription']).toContain(probed!.state);

      expect((await say()).status).toBe('completed');
      expect(launches).toHaveLength(2);
      offset += CODEX_QUOTA_MIN_INTERVAL_MS;
      const [hosted] = await quotas.read('codex');
      console.info('常驻', hosted);
      expect(launches).toHaveLength(2);
      expect(hosted!.state).toBe(probed!.state);
      if (probed!.state === 'available') {
        const drift = Math.abs(hosted!.remainingPercent! - probed!.remainingPercent!);
        expect(drift).toBeLessThanOrEqual(1);
        expect(hosted!.resetsAt).toBeGreaterThan(Date.now());

        expect((await say()).status).toBe('completed');
        const [updated] = await quotas.read('codex');
        console.info('更新后', updated);
        expect(updated!.state).toBe('available');
        expect(updated!.capturedAt).toBeGreaterThan(hosted!.capturedAt!);
      }
    } finally {
      await hosts.dispose();
      await base.dispose();
      await rm(workspace, { recursive: true, force: true });
    }
  }, 180_000);
});
