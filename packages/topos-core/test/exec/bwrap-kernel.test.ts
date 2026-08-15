import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createBwrapBackend } from '@/exec/backends/bwrap';
import { classifyExecution } from '@/exec/classify';
import type { ConfinedArgv, SandboxPolicy } from '@/exec/sandbox';
import { createNodeSandboxHost } from '@/node';

/**
 * **真内核用例**：真的把命令交给 bubblewrap 执行。
 *
 * 它在非 Linux 主机、没装 bwrap 的主机、以及**禁用了非特权用户命名空间**的主机上
 * 自动跳过，因此不能作为任何回归的唯一保障——每条规则在 `bwrap.test.ts` 里
 * 都另有确定性替身把守（那些用例在 macOS 上照跑）。这里的价值只有一个：
 * 证明生成的 argv 在真实内核上确实是那个意思。
 */
const nodeHost = createNodeSandboxHost();
const backend = createBwrapBackend({ host: nodeHost });

/** 一台「没有临时区」的宿主：本用例的目录都在系统临时区内，不排除它就测不到工作区边界。 */
const strict = createBwrapBackend({ host: { ...nodeHost, tempDirs: [] } });

function run(confined: ConfinedArgv): { exitCode: number | null; stderr: string } {
  const [command, ...args] = confined.argv;
  const result = spawnSync(command ?? '', args, { encoding: 'utf8' });
  return { exitCode: result.status, stderr: result.stderr };
}

/**
 * 可跑性本身就是一次**功能探针**：光有 bwrap 二进制不代表限制能生效，
 * 用户命名空间被禁用时它会直接 die（design D8）。
 */
function smokeProbe(): boolean {
  if (!backend.supports()) {
    return false;
  }
  const policy: SandboxPolicy = { mode: 'read-only', workspaceRoot: os.tmpdir() };
  return run(backend.confine(['/bin/true'], policy)).exitCode === 0;
}

const runnable = smokeProbe();

let workspace = '';
let outside = '';

beforeAll(() => {
  if (!runnable) {
    return;
  }
  workspace = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'topos-bw-ws-')));
  outside = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'topos-bw-out-')));
  fs.writeFileSync(path.join(workspace, 'seed.txt'), 'seed\n');
});

afterAll(() => {
  for (const dir of [workspace, outside]) {
    if (dir !== '') {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe.skipIf(!runnable)('exec/backends/bwrap · 真内核', () => {
  it('只读策略下写入工作区失败，且错误输出命中本后端的拒绝方言', () => {
    const policy: SandboxPolicy = { mode: 'read-only', workspaceRoot: workspace };
    const target = path.join(workspace, 'denied.txt');

    const confined = backend.confine(['/bin/sh', '-c', `touch '${target}'`], policy);
    const outcome = run(confined);

    expect(fs.existsSync(target)).toBe(false);
    expect(classifyExecution(outcome, confined).verdict).toBe('denied');
    expect(classifyExecution(outcome, confined).evidence.join('\n')).toContain(
      'Read-only file system',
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

  it('只读策略下仍写得进 /dev/null——设备节点不受只读挂载约束', () => {
    const policy: SandboxPolicy = { mode: 'read-only', workspaceRoot: workspace };

    const outcome = run(backend.confine(['/bin/sh', '-c', 'echo hi > /dev/null'], policy));

    expect(outcome.exitCode).toBe(0);
  });

  it('工作区可写策略放行工作区内的写入，仍拒绝工作区之外的写入', () => {
    const policy: SandboxPolicy = { mode: 'workspace-write', workspaceRoot: workspace };
    const allowed = path.join(workspace, 'allowed.txt');
    const escaped = path.join(outside, 'escaped.txt');

    expect(run(strict.confine(['/bin/sh', '-c', `touch '${allowed}'`], policy)).exitCode).toBe(0);
    const blocked = strict.confine(['/bin/sh', '-c', `touch '${escaped}'`], policy);
    const outcome = run(blocked);

    expect(fs.existsSync(allowed)).toBe(true);
    expect(fs.existsSync(escaped)).toBe(false);
    expect(classifyExecution(outcome, blocked).verdict).toBe('denied');
  });

  it('嵌套子进程同样受限：限制随进程树继承，不是只管第一层', () => {
    const policy: SandboxPolicy = { mode: 'workspace-write', workspaceRoot: workspace };
    const target = path.join(outside, 'nested.txt');

    const confined = strict.confine(['/bin/sh', '-c', `/bin/sh -c "touch '${target}'"`], policy);
    const outcome = run(confined);

    expect(fs.existsSync(target)).toBe(false);
    expect(classifyExecution(outcome, confined).verdict).toBe('denied');
  });

  it('载荷不存在时 bwrap 自己失败，被判为运行器失败而非普通任务失败', () => {
    const policy: SandboxPolicy = { mode: 'read-only', workspaceRoot: workspace };

    const confined = backend.confine([path.join(workspace, 'no-such-binary')], policy);
    const attribution = classifyExecution(run(confined), confined);

    expect(attribution.verdict).toBe('runner-failure');
    expect(attribution.evidence.join('\n')).toContain('bwrap: ');
  });
});

describe('真内核用例的可用性本身也要被看见', () => {
  it('非 Linux 主机上必定跳过，不会伪装成跑过了', () => {
    expect(runnable && process.platform !== 'linux').toBe(false);
  });
});
