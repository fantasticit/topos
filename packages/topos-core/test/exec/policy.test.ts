import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { isUnrestricted, resolveSandboxPolicy } from '@/exec/policy';
import { assertConfinedPolicy, createSandbox, type SandboxPolicy } from '@/exec/sandbox';
import { createNodePathResolver } from '@/node';
import type { PathResolver } from '@/scope/paths';

import { stubBackend } from './support';

/**
 * 与 `test/scope/paths.test.ts` 同一取舍：**故意用真实文件系统**。
 * 本节要验证的正是「文件系统语义」与「词法语义」的差异，mock 掉它就等于把被测边界抹掉。
 */
const resolver: PathResolver = createNodePathResolver();

let base = '';

/** 不能用 `path.join`：它当场折叠 `..`，被测代码就见不到那一段了。 */
function rawJoin(...parts: readonly string[]): string {
  return parts.join(path.sep);
}

beforeAll(() => {
  base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'topos-exec-policy-')));
  fs.mkdirSync(path.join(base, 'real', 'deep'), { recursive: true });
  fs.symlinkSync(path.join(base, 'real', 'deep'), path.join(base, 'link'), 'dir');
});

afterAll(() => {
  fs.rmSync(base, { recursive: true, force: true });
});

describe('exec/policy 工作区根：先 realpath 再词法规范化', () => {
  it('含 symlink/.. 的目录解析到软链目标的父目录，而不是词法拼出来的目录', () => {
    const resolved = resolveSandboxPolicy({
      workspaceRoot: rawJoin(base, 'link', '..'),
      resolver,
      deploymentMode: 'workspace-write',
    });

    expect(resolved.policy.workspaceRoot).toBe(path.join(base, 'real'));
    expect(resolved.policy.workspaceRoot).not.toBe(base);
  });

  it('相对路径按基准目录解析，基准目录含软链时落到进程真实运行的目录', () => {
    const resolved = resolveSandboxPolicy({
      workspaceRoot: '..',
      base: path.join(base, 'link'),
      resolver,
      deploymentMode: 'read-only',
    });

    expect(resolved.policy.workspaceRoot).toBe(path.join(base, 'real'));
  });

  it('解析出来的根可以直接喂给接缝——否则边界判定会在 provider 里再被拒一次', () => {
    const resolved = resolveSandboxPolicy({
      workspaceRoot: rawJoin(base, 'link', '..'),
      resolver,
      deploymentMode: 'read-only',
    });
    const sandbox = createSandbox({ backends: [stubBackend({ id: 'seatbelt' })] });

    const confined = sandbox.confine(['/bin/echo'], assertConfinedPolicy(resolved.policy));

    expect(confined.argv).toContain(path.join(base, 'real'));
  });
});

describe('exec/policy 模式优先级', () => {
  // `base` 在 beforeAll 里才有值，因此必须惰性取——describe 体在收集阶段就执行了。
  const common = (): { workspaceRoot: string; resolver: PathResolver } => ({
    workspaceRoot: base,
    resolver,
  });

  it('显式批准的模式压过会话记录与部署默认', () => {
    const resolved = resolveSandboxPolicy({
      ...common(),
      approvedMode: 'workspace-write',
      sessionMode: 'read-only',
      deploymentMode: 'read-only',
    });

    expect(resolved.policy.mode).toBe('workspace-write');
    expect(resolved.modeSource).toBe('approval');
  });

  it('没有批准时用会话记录的模式，压过部署默认', () => {
    const resolved = resolveSandboxPolicy({
      ...common(),
      sessionMode: 'workspace-write',
      deploymentMode: 'read-only',
    });

    expect(resolved.policy.mode).toBe('workspace-write');
    expect(resolved.modeSource).toBe('session');
  });

  it('两者都没有时才落到部署默认', () => {
    const resolved = resolveSandboxPolicy({ ...common(), deploymentMode: 'read-only' });

    expect(resolved.policy.mode).toBe('read-only');
    expect(resolved.modeSource).toBe('deployment');
  });

  it('批准可以收紧而不只是放宽：优先级与方向无关', () => {
    const resolved = resolveSandboxPolicy({
      ...common(),
      approvedMode: 'read-only',
      sessionMode: 'workspace-write',
      deploymentMode: 'workspace-write',
    });

    expect(resolved.policy.mode).toBe('read-only');
    expect(resolved.modeSource).toBe('approval');
  });

  it('会话 id 原样带在策略上，供后端与遥测归因', () => {
    const resolved = resolveSandboxPolicy({
      ...common(),
      deploymentMode: 'read-only',
      sessionId: 's-42',
    });

    expect(resolved.policy.sessionId).toBe('s-42');
  });
});

describe('exec/policy 不受限模式是调用方的显式分支', () => {
  it('解析出 danger-full-access 时被标记为不受限，由调用方直接启动原命令行', () => {
    const resolved = resolveSandboxPolicy({
      workspaceRoot: base,
      resolver,
      deploymentMode: 'danger-full-access',
    });
    const calls: SandboxPolicy[] = [];
    const sandbox = createSandbox({ backends: [stubBackend({ id: 'seatbelt', calls })] });

    const argv = isUnrestricted(resolved.policy)
      ? ['/bin/echo', 'hi']
      : sandbox.confine(['/bin/echo', 'hi'], assertConfinedPolicy(resolved.policy)).argv;

    expect(argv).toEqual(['/bin/echo', 'hi']);
    expect(calls).toEqual([]);
  });

  it('受限模式一律判定为「需要包装」', () => {
    const resolved = resolveSandboxPolicy({
      workspaceRoot: base,
      resolver,
      deploymentMode: 'workspace-write',
    });

    expect(isUnrestricted(resolved.policy)).toBe(false);
  });
});

describe('exec/policy 策略随调用携带', () => {
  it('两个消费者交错地用不同策略调用同一个 provider，结果互不干扰', () => {
    const calls: SandboxPolicy[] = [];
    const sandbox = createSandbox({ backends: [stubBackend({ id: 'seatbelt', calls })] });
    const readOnly: SandboxPolicy = { mode: 'read-only', workspaceRoot: '/ws/a' };
    const writable: SandboxPolicy = { mode: 'workspace-write', workspaceRoot: '/ws/b' };

    const first = sandbox.confine(['/bin/a'], readOnly);
    const second = sandbox.confine(['/bin/b'], writable);
    const firstAgain = sandbox.confine(['/bin/a'], readOnly);

    expect(first.argv).toEqual(['stub:seatbelt', 'read-only', '/ws/a', '/bin/a']);
    expect(second.argv).toEqual(['stub:seatbelt', 'workspace-write', '/ws/b', '/bin/b']);
    expect(firstAgain.argv).toEqual(first.argv);
    expect(calls.map((entry) => entry.mode)).toEqual(['read-only', 'workspace-write', 'read-only']);
  });

  it('provider 上没有可写状态：拿不到任何可改的字段，也就无从被上一次调用污染', () => {
    const sandbox = createSandbox({ backends: [stubBackend({ id: 'seatbelt' })] });

    expect(Object.isFrozen(sandbox)).toBe(true);
    expect(Object.keys(sandbox)).toEqual(['confine']);
  });
});
