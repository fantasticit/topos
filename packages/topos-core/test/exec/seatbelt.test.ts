import { describe, expect, it } from 'vitest';

import {
  SEATBELT_BACKEND_ID,
  SEATBELT_EXEC_PATH,
  createSeatbeltBackend,
} from '@/exec/backends/seatbelt';
import { createSandbox, isSandboxError, type SandboxPolicy } from '@/exec/sandbox';

import { stubHost } from './support';

const backend = createSeatbeltBackend({ host: stubHost() });

const readOnly: SandboxPolicy = { mode: 'read-only', workspaceRoot: '/ws/files' };
const writable: SandboxPolicy = { mode: 'workspace-write', workspaceRoot: '/ws/files' };

/**
 * 包装结果里的策略正文。
 *
 * 完整形态是 `env LC_ALL=C LC_MESSAGES=C sandbox-exec -p <profile> -- <argv...>`
 * ——固定语言环境包在最外层（design D6.1），因此正文落在下标 5 而不是 2。
 */
function profileOf(policy: SandboxPolicy): string {
  return backend.confine(['/bin/echo', 'hi'], policy).argv[5] ?? '';
}

describe('exec/backends/seatbelt 可用性', () => {
  it('macOS 且 sandbox-exec 可执行时才参与', () => {
    expect(backend.supports()).toBe(true);
    expect(backend.id).toBe(SEATBELT_BACKEND_ID);
  });

  it('非 macOS 主机上不参与——报告能用而实际不生效，比不可用更危险', () => {
    const linux = createSeatbeltBackend({ host: stubHost({ platform: 'linux' }) });

    expect(linux.supports()).toBe(false);
  });

  it('sandbox-exec 不存在时不参与（系统裁剪 / 未来版本移除）', () => {
    const stripped = createSeatbeltBackend({ host: stubHost({ isExecutable: () => false }) });

    expect(stripped.supports()).toBe(false);
  });

  it('env(1) 不存在时同样不参与——固定语言环境的注入点没了，包装出来的命令行起不来', () => {
    // macOS 上本后端常是唯一候选、因而跳过功能探测：没有探针会替它发现这件事。
    const noEnv = createSeatbeltBackend({
      host: stubHost({ isExecutable: (file: string) => file === SEATBELT_EXEC_PATH }),
    });

    expect(noEnv.supports()).toBe(false);
  });

  it('在只有它一个候选、且它不可用时，接缝 fail-closed', () => {
    const sandbox = createSandbox({
      backends: [createSeatbeltBackend({ host: stubHost({ platform: 'linux' }) })],
    });

    let returned: unknown = 'never-assigned';
    try {
      returned = sandbox.confine(['/bin/echo'], readOnly);
    } catch (error) {
      expect(isSandboxError(error, 'SANDBOX_UNAVAILABLE')).toBe(true);
    }
    expect(returned).toBe('never-assigned');
  });
});

describe('exec/backends/seatbelt 包装形态', () => {
  it('把原 argv 包进 sandbox-exec，策略经 -p 内联传入，`--` 隔开载荷', () => {
    const confined = backend.confine(['/bin/echo', '-n', 'hi'], readOnly);

    // 固定语言环境在最外层：`sandbox-exec` 自己没有设环境变量的选项，只能用 env(1)
    // 包一道，而包在外层才连它自己的 `execvp() … : <strerror>` 一起固定（D6.1）。
    expect(confined.argv.slice(0, 3)).toEqual(['/usr/bin/env', 'LC_ALL=C', 'LC_MESSAGES=C']);
    expect(confined.argv[3]).toBe(SEATBELT_EXEC_PATH);
    expect(confined.argv[4]).toBe('-p');
    expect(confined.argv.slice(6)).toEqual(['--', '/bin/echo', '-n', 'hi']);
  });

  it('报告 full：Seatbelt 能完整覆盖本词汇表承诺的文件效果', () => {
    expect(backend.confine(['/bin/echo'], readOnly).enforcement).toBe('full');
    expect(backend.confine(['/bin/echo'], writable).enforcement).toBe('full');
  });

  it('带回本后端自己的拒绝方言与运行器失败规则，不含别的后端的方言', () => {
    const confined = backend.confine(['/bin/echo'], readOnly);

    expect(confined.denialSignatures).toEqual(['Operation not permitted']);
    expect(confined.denialSignatures).not.toContain('Read-only file system');
    expect(confined.runnerFailureRules).toEqual([
      { allowedExitCodes: [64, 65, 71], fatalSignatures: ['sandbox-exec: '] },
    ]);
  });
});

describe('exec/backends/seatbelt 策略正文', () => {
  it('只读策略拒绝一切写，只放行必需的写入汇', () => {
    const profile = profileOf(readOnly);

    expect(profile).toContain('(deny file-write*)');
    expect(profile).toContain('(allow file-write* (literal "/dev/null"))');
    expect(profile).not.toContain('(subpath "/ws/files")');
  });

  it('工作区可写策略放行工作区与临时区，其余不出现在放行表里', () => {
    const profile = profileOf(writable);

    expect(profile).toContain('(allow file-write* (subpath "/ws/files"))');
    expect(profile).toContain('(allow file-write* (subpath "/private/tmp"))');
    expect(profile).toContain('(deny file-write*)');
    expect(profile).not.toContain('(subpath "/")');
  });

  it('只读与可写两份正文的差异只在放行表上，且互不污染', () => {
    const first = profileOf(readOnly);
    const second = profileOf(writable);
    const firstAgain = profileOf(readOnly);

    expect(firstAgain).toBe(first);
    expect(second).not.toBe(first);
    expect(second.startsWith(first)).toBe(true);
  });

  it('词汇表只管文件效果：策略正文不碰网络与进程可见性', () => {
    const profile = profileOf(writable);

    expect(profile).not.toContain('network');
    expect(profile).not.toContain('mach-lookup');
    expect(profile).not.toContain('process-info');
  });

  it('路径里的引号被转义，不能把策略正文撑开', () => {
    const tricky: SandboxPolicy = { mode: 'workspace-write', workspaceRoot: '/ws/we"ird' };

    expect(profileOf(tricky)).toContain('(allow file-write* (subpath "/ws/we\\"ird"))');
  });

  it('路径含控制字符时直接拒绝，而不是发一份语义不明的策略出去', () => {
    const evil: SandboxPolicy = { mode: 'workspace-write', workspaceRoot: '/ws/a\nb' };

    let returned: unknown = 'never-assigned';
    try {
      returned = backend.confine(['/bin/echo'], evil);
    } catch (error) {
      expect(isSandboxError(error, 'INVALID_WORKSPACE_ROOT')).toBe(true);
    }
    expect(returned).toBe('never-assigned');
  });

  it('临时区来自宿主事实而非硬编码：宿主没有临时区时放行表里就没有它', () => {
    const bare = createSeatbeltBackend({ host: stubHost({ tempDirs: [] }) });

    const profile = bare.confine(['/bin/echo'], writable).argv[5] ?? '';

    expect(profile).toContain('(allow file-write* (subpath "/ws/files"))');
    expect(profile).not.toContain('/private/tmp');
  });
});
