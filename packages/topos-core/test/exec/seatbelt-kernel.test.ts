import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createSeatbeltBackend } from '@/exec/backends/seatbelt';
import { classifyExecution } from '@/exec/classify';
import type { ConfinedArgv, SandboxPolicy } from '@/exec/sandbox';
import { createNodeSandboxHost } from '@/node';

/**
 * **真内核用例**：真的把命令交给 Seatbelt 执行。
 *
 * 它在非 macOS 主机上自动跳过，因此**不能**作为任何回归的唯一保障——
 * 每条规则在 `seatbelt.test.ts` / `classify.test.ts` 里都另有确定性替身把守。
 * 这里的价值只有一个：证明生成的策略正文在真实内核上确实是那个意思。
 */
const nodeHost = createNodeSandboxHost();
const backend = createSeatbeltBackend({ host: nodeHost });

/**
 * 一台「没有临时区」的宿主。测「工作区之外被拒」必须用它：
 * 本用例的临时目录本身就在系统临时区里，而 `workspace-write` 按约定放行临时区——
 * 拿真实宿主去测，测的是「临时区被放行」，根本碰不到工作区边界那条线。
 */
const strict = createSeatbeltBackend({ host: { ...nodeHost, tempDirs: [] } });

const runnable = backend.supports();

let workspace = '';
let outside = '';

function run(
  confined: ConfinedArgv,
  extra: readonly string[] = [],
): {
  exitCode: number | null;
  stderr: string;
} {
  const argv = [...confined.argv, ...extra];
  const [command, ...args] = argv;
  const result = spawnSync(command ?? '', args, { encoding: 'utf8' });
  return { exitCode: result.status, stderr: result.stderr };
}

beforeAll(() => {
  outside = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'topos-outside-')));
  workspace = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'topos-ws-')));
  fs.writeFileSync(path.join(workspace, 'seed.txt'), 'seed\n');
});

afterAll(() => {
  for (const dir of [workspace, outside]) {
    if (dir !== '') {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe.skipIf(!runnable)('exec/backends/seatbelt · 真内核', () => {
  it('只读策略下写入工作区失败，且错误输出命中本后端的拒绝方言', () => {
    const policy: SandboxPolicy = { mode: 'read-only', workspaceRoot: workspace };
    const target = path.join(workspace, 'denied.txt');

    const confined = backend.confine(['/usr/bin/touch', target], policy);
    const outcome = run(confined);

    expect(fs.existsSync(target)).toBe(false);
    expect(outcome.exitCode).not.toBe(0);
    expect(classifyExecution(outcome, confined).verdict).toBe('denied');
    expect(classifyExecution(outcome, confined).evidence.join('\n')).toContain(
      'Operation not permitted',
    );
  });

  it('只读策略仍可读取工作区内容——read-only 管的是写效果', () => {
    const policy: SandboxPolicy = { mode: 'read-only', workspaceRoot: workspace };

    const confined = backend.confine(['/bin/cat', path.join(workspace, 'seed.txt')], policy);
    const [command, ...args] = confined.argv;
    const result = spawnSync(command ?? '', args, { encoding: 'utf8' });

    expect(result.status).toBe(0);
    expect(result.stdout).toBe('seed\n');
  });

  it('工作区可写策略放行工作区内的写入', () => {
    const policy: SandboxPolicy = { mode: 'workspace-write', workspaceRoot: workspace };
    const target = path.join(workspace, 'allowed.txt');

    const confined = backend.confine(['/usr/bin/touch', target], policy);
    const outcome = run(confined);

    expect(outcome.exitCode).toBe(0);
    expect(fs.existsSync(target)).toBe(true);
    expect(classifyExecution(outcome, confined).verdict).toBe('ordinary');
  });

  it('工作区可写策略仍拒绝工作区之外的写入', () => {
    const policy: SandboxPolicy = { mode: 'workspace-write', workspaceRoot: workspace };
    const target = path.join(outside, 'escaped.txt');

    const confined = strict.confine(['/usr/bin/touch', target], policy);
    const outcome = run(confined);

    expect(fs.existsSync(target)).toBe(false);
    expect(classifyExecution(outcome, confined).verdict).toBe('denied');
  });

  it('嵌套子进程同样受限：限制随进程树继承，而不是只管第一层', () => {
    const policy: SandboxPolicy = { mode: 'workspace-write', workspaceRoot: workspace };
    const target = path.join(outside, 'nested.txt');

    const confined = strict.confine(['/bin/sh', '-c', `/usr/bin/touch '${target}'`], policy);
    const outcome = run(confined);

    expect(fs.existsSync(target)).toBe(false);
    expect(classifyExecution(outcome, confined).verdict).toBe('denied');
  });

  it('工作区可写策略放行后端约定的临时区——工具把中间文件写进 TMPDIR 是常态', () => {
    const policy: SandboxPolicy = { mode: 'workspace-write', workspaceRoot: workspace };
    const target = path.join(outside, 'in-temp-area.txt');

    // `outside` 位于系统临时区内：真实宿主放行它，而声明了空临时区的 strict 不放行。
    expect(nodeHost.tempDirs.some((dir) => target.startsWith(`${dir}${path.sep}`))).toBe(true);
    const outcome = run(backend.confine(['/usr/bin/touch', target], policy));

    expect(outcome.exitCode).toBe(0);
    expect(fs.existsSync(target)).toBe(true);
  });

  it('工作区内指向外部的软链同样写不进去——内核按真实路径判定，不吃词法前缀那一套', () => {
    const policy: SandboxPolicy = { mode: 'workspace-write', workspaceRoot: workspace };
    const link = path.join(workspace, 'escape-link');
    fs.symlinkSync(outside, link, 'dir');
    const target = path.join(link, 'through-symlink.txt');

    const outcome = run(strict.confine(['/usr/bin/touch', target], policy));

    // 这正是「内核说的」强于「我们判定的」之处（design D13）：
    // 纯前缀比对会把 `<ws>/escape-link/x` 判成工作区内，内核不会。
    expect(fs.existsSync(path.join(outside, 'through-symlink.txt'))).toBe(false);
    expect(classifyExecution(outcome, strict.confine(['/usr/bin/touch'], policy)).verdict).toBe(
      'denied',
    );
  });

  it('载荷不存在时 sandbox-exec 自己失败，被判为运行器失败而非普通任务失败', () => {
    const policy: SandboxPolicy = { mode: 'read-only', workspaceRoot: workspace };

    const confined = backend.confine([path.join(workspace, 'no-such-binary')], policy);
    const outcome = run(confined);

    const attribution = classifyExecution(outcome, confined);
    expect(attribution.verdict).toBe('runner-failure');
    expect(attribution.evidence.join('\n')).toContain('sandbox-exec:');
  });

  it('受限命令以「无匹配」的退出码 1 结束时不被判为运行器失败', () => {
    const policy: SandboxPolicy = { mode: 'read-only', workspaceRoot: workspace };

    const confined = backend.confine(
      ['/usr/bin/grep', 'zzzz-no-such-token', path.join(workspace, 'seed.txt')],
      policy,
    );
    const outcome = run(confined);

    expect(outcome.exitCode).toBe(1);
    expect(classifyExecution(outcome, confined).verdict).toBe('ordinary');
  });
});

describe('真内核用例的可用性本身也要被看见', () => {
  it('macOS 上必须真跑，不允许悄悄跳过', () => {
    expect(runnable).toBe(process.platform === 'darwin');
  });
});
