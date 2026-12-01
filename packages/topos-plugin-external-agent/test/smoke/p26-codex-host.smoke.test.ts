/**
 * **P2-6 真实冒烟：本机 Codex，经本插件的 Node 进程监督启动常驻 app-server。**
 *
 * 缺省跳过；会调用真实 Codex、消耗订阅额度，只在设了 `TOPOS_P26_CODEX_SMOKE=1` 时运行（命令与预期见
 * `openspec/changes/meyli-session-engines/slices/p2-6.md` 末尾）。只在 macOS / Linux 上跑：结束进程用
 * `pgrep` 与 `lsof` 按启动目录找常驻进程。
 *
 * 场景（两个临时工作区、三个会话）：
 *  1. 甲工作区两个会话、乙工作区一个会话同时开跑：只起两个进程（每工作区一个）；甲一在长命令中被停止，
 *     甲二、乙一照常完成，各自工作区的计数文件各多一行、被停止那条命令没有写入。
 *  2. 甲二再跑一条「先写一行再长睡」的命令，写入后结束甲工作区的常驻进程：该轮失败；下一句起新进程
 *     `thread/resume` 续接并完成，计数文件不再增加（结果未知的命令没有被重放）。
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { createNodeProcessSupervisor } from '@/node/supervisor.js';
import type { ProcessSupervisor, ProviderEvent, ProviderResult } from '@/ports.js';
import { CodexHosts } from '@/providers/codex-thread.js';

const RUN = process.env.TOPOS_P26_CODEX_SMOKE === '1';
const COUNT = 'count.txt';

function lines(dir: string): string[] {
  const file = path.join(dir, COUNT);
  return existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean) : [];
}

function command(shell: string): string {
  return `Run exactly this shell command in the current directory, then reply with the single word done: ${shell}`;
}

/** 启动目录是 `dir` 的 app-server 进程（含平台监督器的引导进程）。 */
function appServersIn(dir: string): number[] {
  let listed = '';
  try {
    listed = execFileSync('pgrep', ['-f', 'app-server'], { encoding: 'utf8' });
  } catch {
    return [];
  }
  return listed
    .split('\n')
    .filter(Boolean)
    .map(Number)
    .filter((pid) => {
      try {
        const cwd = execFileSync('lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn'], {
          encoding: 'utf8',
        });
        return cwd.split('\n').some((line) => line === `n${dir}`);
      } catch {
        return false;
      }
    });
}

function environment(): Record<string, string> {
  return Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] => entry[1] !== undefined,
    ),
  );
}

describe.skipIf(!RUN || process.platform === 'win32')('P2-6 真实冒烟（本机 Codex）', () => {
  it('两工作区三会话两进程；停一个不影响其他；结束进程后续接且副作用计数不增', async () => {
    const roots = await Promise.all(
      ['a', 'b'].map(async (name) => realpath(await mkdtemp(path.join(tmpdir(), `p26-${name}-`)))),
    );
    const [a, b] = roots as [string, string];
    const base = createNodeProcessSupervisor();
    const launches: string[] = [];
    const supervisor: ProcessSupervisor = {
      launch(options) {
        launches.push(options.cwd);
        return base.launch(options);
      },
      dispose: () => base.dispose(),
    };
    const hosts = new CodexHosts({ supervisor, env: environment() });
    const run = (
      key: string,
      cwd: string,
      prompt: string,
      options: { sessionId?: string; signal?: AbortSignal; events?: ProviderEvent[] } = {},
    ): Promise<ProviderResult> =>
      hosts.run({
        profile: {
          id: 'engine:codex',
          name: 'Codex',
          provider: 'codex',
          command: 'codex',
          enabled: true,
        },
        cwd,
        prompt,
        sessionKey: key,
        access: { level: 'workspace-write' },
        signal: options.signal ?? new AbortController().signal,
        ...(options.sessionId === undefined ? {} : { sessionId: options.sessionId }),
        async emit(event) {
          options.events?.push(event);
        },
      });
    try {
      const stop = new AbortController();
      const stopped: ProviderEvent[] = [];
      const first = run('a1', a, command(`sleep 60 && echo a1 >> ${COUNT}`), {
        signal: stop.signal,
        events: stopped,
      });
      const second = run('a2', a, command(`echo a2 >> ${COUNT}`));
      const third = run('b1', b, command(`echo b1 >> ${COUNT}`));
      await vi.waitFor(
        () => expect(stopped.some((e) => e.kind === 'tool' && e.phase === 'start')).toBe(true),
        { timeout: 180_000, interval: 500 },
      );
      stop.abort();
      const results = await Promise.all([first, second, third]);
      expect(results.map((one) => one.status)).toEqual(['cancelled', 'completed', 'completed']);
      expect(launches).toEqual([a, b]);
      expect([lines(a), lines(b)]).toEqual([['a2'], ['b1']]);

      const killedTurn = run('a2', a, command(`echo second >> ${COUNT} && sleep 60`), {
        sessionId: results[1]!.sessionId!,
      });
      await vi.waitFor(() => expect(lines(a)).toContain('second'), {
        timeout: 180_000,
        interval: 500,
      });
      for (const pid of appServersIn(a)) {
        process.kill(pid, 'SIGKILL');
      }
      const killed = await killedTurn;
      expect(killed.status).toBe('failed');
      const quiet = 'Reply with the single word ok. Do not run any commands.';
      const resumed = await run('a2', a, quiet, {
        sessionId: killed.sessionId ?? results[1]!.sessionId!,
      });
      expect(resumed.status).toBe('completed');
      expect(launches).toEqual([a, b, a]);
      expect(lines(a)).toEqual(['a2', 'second']);
    } finally {
      await hosts.dispose();
      await supervisor.dispose();
      await Promise.all(roots.map((dir) => rm(dir, { recursive: true, force: true })));
    }
  }, 600_000);
});
