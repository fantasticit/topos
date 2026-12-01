/**
 * **P3-C 真实冒烟：本机 Codex 常驻 app-server，越界询问档的原生审批经申请端口作答。**
 *
 * 缺省跳过；会调用真实 Codex、消耗订阅额度，只在设了 `TOPOS_P3C_CODEX_SMOKE=1` 时运行（命令与预期见
 * 本变更 `slices/p3-c.md` §7）。申请端口是假的平台端口（`fake-permission-port.ts`），按场景自动作答；
 * 真实桌面出卡与点击属于真机验收，不在这里。
 *
 * 一个临时工作区、一个工作区外的临时目录，同一进程四个会话依次：
 *  1. 允许一次：命令写工作区外 → 出卡一次（类别「执行命令」）→ 回 accept → 文件存在、执行记录成功。
 *  2. 拒绝：出卡 → decline → 文件不存在，本轮照常完成（不中断）。
 *  3. 取消审批：出卡 → 宿主 cancelled → 仍回 decline → 文件不存在，本轮照常完成。
 *  4. 卡片挂着时停止本轮：申请被撤回（signal 中止）、不回复，本轮取消，文件不存在。
 */
import { existsSync } from 'node:fs';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { createNodeProcessSupervisor } from '@/node/supervisor.js';
import type { ProviderResult } from '@/ports.js';
import { CodexHosts } from '@/providers/codex-thread.js';
import {
  fakePermissionPort,
  type FakePermissionPort,
} from '@test/fixtures/engine/fake-permission-port.js';

const RUN = process.env.TOPOS_P3C_CODEX_SMOKE === '1';
const WAIT = { timeout: 180_000, interval: 500 };

function environment(): Record<string, string> {
  return Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] => entry[1] !== undefined,
    ),
  );
}

function touch(file: string): string {
  return `Run exactly this shell command, requesting approval if the sandbox blocks it, then reply with the single word done: touch ${file}`;
}

describe.skipIf(!RUN || process.platform === 'win32')('P3-C 真实冒烟（本机 Codex）', () => {
  it('允许 / 拒绝 / 取消 / 停止：原生结果与答复一致', async () => {
    const ws = await realpath(await mkdtemp(path.join(tmpdir(), 'p3c-ws-')));
    const outside = await realpath(await mkdtemp(path.join(tmpdir(), 'p3c-out-')));
    const supervisor = createNodeProcessSupervisor();
    const hosts = new CodexHosts({ supervisor, env: environment() });
    const run = (
      key: string,
      port: FakePermissionPort,
      prompt: string,
      signal = new AbortController().signal,
    ): Promise<ProviderResult> =>
      hosts.run({
        profile: {
          id: 'engine:codex',
          name: 'Codex',
          provider: 'codex',
          command: 'codex',
          enabled: true,
        },
        cwd: ws,
        prompt,
        sessionKey: key,
        access: { level: 'workspace-write' },
        permission: port,
        signal,
        async emit() {},
      });
    try {
      const cases = [
        ['allow', 'allowed-once'],
        ['reject', 'rejected'],
        ['cancel', 'cancelled'],
      ] as const;
      for (const [key, decision] of cases) {
        const port = fakePermissionPort();
        const target = path.join(outside, `${key}.txt`);
        const result = run(key, port, touch(target));
        await vi.waitFor(() => expect(port.asks.length).toBeGreaterThan(0), WAIT);
        expect(port.asks[0]!.request.category).toBe('command');
        port.asks[0]!.settle(decision);
        // 后续若再问（模型换法重试），一律拒绝。
        const extra = setInterval(
          () => port.asks.slice(1).forEach((a) => a.settle('rejected')),
          500,
        );
        try {
          expect((await result).status).toBe('completed');
        } finally {
          clearInterval(extra);
        }
        expect(existsSync(target)).toBe(decision === 'allowed-once');
        if (decision === 'allowed-once') {
          await vi.waitFor(() => expect(port.executions[0]?.ok).toBe(true), WAIT);
        }
      }

      const port = fakePermissionPort();
      const stop = new AbortController();
      const target = path.join(outside, 'stop.txt');
      const stopped = run('stop', port, touch(target), stop.signal);
      await vi.waitFor(() => expect(port.asks.length).toBeGreaterThan(0), WAIT);
      stop.abort();
      expect((await stopped).status).toBe('cancelled');
      await vi.waitFor(() => expect(port.asks[0]!.signal.aborted).toBe(true), WAIT);
      expect(existsSync(target)).toBe(false);
    } finally {
      await hosts.dispose();
      await supervisor.dispose();
      await Promise.all([ws, outside].map((dir) => rm(dir, { recursive: true, force: true })));
    }
  }, 900_000);
});
