import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { BWRAP_BACKEND_ID, BWRAP_EXEC_PATH, createBwrapBackend } from '@/exec/backends/bwrap';
import { classifyExecution } from '@/exec/classify';
import {
  createSandbox,
  isSandboxError,
  type ConfinedArgv,
  type SandboxHost,
  type SandboxPolicy,
} from '@/exec/sandbox';

import { stubHost } from './support';

/** 一台「装了 bwrap 的 Linux」。宿主事实全部替身化，本文件不依赖任何真实内核能力。 */
function linuxHost(overrides: Partial<SandboxHost> = {}): SandboxHost {
  return stubHost({
    platform: 'linux',
    tempDirs: ['/tmp'],
    isExecutable: (file: string) => file === BWRAP_EXEC_PATH,
    ...overrides,
  });
}

const backend = createBwrapBackend({ host: linuxHost() });

const readOnly: SandboxPolicy = { mode: 'read-only', workspaceRoot: '/ws/files' };
const writable: SandboxPolicy = { mode: 'workspace-write', workspaceRoot: '/ws/files' };

describe('exec/backends/bwrap 可用性', () => {
  it('Linux 且 bwrap 可执行时才参与', () => {
    expect(backend.supports()).toBe(true);
    expect(backend.id).toBe(BWRAP_BACKEND_ID);
  });

  it('非 Linux 主机上不参与——bwrap 的机制是内核命名空间，别处没有等价物', () => {
    const mac = createBwrapBackend({ host: linuxHost({ platform: 'darwin' }) });

    expect(mac.supports()).toBe(false);
  });

  it('bwrap 二进制不存在时不参与，且不抛错', () => {
    const bare = createBwrapBackend({ host: linuxHost({ isExecutable: () => false }) });

    expect(bare.supports()).toBe(false);
  });

  it('在只有它一个候选、且它不可用时，接缝 fail-closed', () => {
    const sandbox = createSandbox({
      backends: [createBwrapBackend({ host: linuxHost({ isExecutable: () => false }) })],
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

describe('exec/backends/bwrap 包装形态', () => {
  it('只读策略：整个根只读绑定，只额外放行必要写入汇 /dev/null', () => {
    const confined = backend.confine(['/bin/echo', '-n', 'hi'], readOnly);

    expect(confined.argv).toEqual([
      BWRAP_EXEC_PATH,
      '--ro-bind',
      '/',
      '/',
      '--dev-bind',
      '/dev/null',
      '/dev/null',
      // 固定语言环境走 bwrap 原生的 --setenv（design D6.1）：不注入的话，
      // 中文系统上载荷的 `Read-only file system` 会变成中文，拒绝判定整体失效。
      '--setenv',
      'LC_ALL',
      'C',
      '--setenv',
      'LC_MESSAGES',
      'C',
      '--die-with-parent',
      '--',
      '/bin/echo',
      '-n',
      'hi',
    ]);
  });

  it('工作区可写策略：在只读根之后追加工作区与临时区的读写绑定，顺序不可颠倒', () => {
    const confined = backend.confine(['/bin/echo'], writable);

    expect(confined.argv).toEqual([
      BWRAP_EXEC_PATH,
      '--ro-bind',
      '/',
      '/',
      '--dev-bind',
      '/dev/null',
      '/dev/null',
      '--bind',
      '/ws/files',
      '/ws/files',
      '--bind',
      '/tmp',
      '/tmp',
      '--setenv',
      'LC_ALL',
      'C',
      '--setenv',
      'LC_MESSAGES',
      'C',
      '--die-with-parent',
      '--',
      '/bin/echo',
    ]);
  });

  it('临时区来自宿主事实而非硬编码：宿主没有临时区时就不绑定它', () => {
    const bare = createBwrapBackend({ host: linuxHost({ tempDirs: [] }) });

    expect(bare.confine(['/bin/echo'], writable).argv).not.toContain('/tmp');
  });

  it('载荷用 `--` 隔开：argv[0] 以 `-` 起头时不会被 bwrap 的选项解析吃掉', () => {
    const confined = backend.confine(['-weird-binary', '-x'], readOnly);

    expect(confined.argv.slice(-3)).toEqual(['--', '-weird-binary', '-x']);
  });

  it('报告 full：挂载命名空间由内核强制并随进程树继承', () => {
    expect(backend.confine(['/bin/echo'], readOnly).enforcement).toBe('full');
    expect(backend.confine(['/bin/echo'], writable).enforcement).toBe('full');
  });

  it('词汇表只管文件效果：不出现任何网络或进程可见性参数', () => {
    const argv = backend.confine(['/bin/echo'], writable).argv;

    // 网络管控是独立接缝（design D2），加 --unshare-net 就是实现一个未被声明的语义。
    expect(argv).not.toContain('--unshare-net');
    expect(argv).not.toContain('--share-net');
    // 进程可见性同理：--unshare-pid 配 --proc 会改变 /proc 的可见内容。
    expect(argv).not.toContain('--unshare-pid');
    expect(argv).not.toContain('--proc');
    expect(argv.filter((arg) => arg.startsWith('--unshare'))).toEqual([]);
  });

  it('带回本后端自己的拒绝方言与运行器失败规则，不含别的后端的方言', () => {
    const confined = backend.confine(['/bin/echo'], readOnly);

    expect(confined.denialSignatures).toEqual(['Read-only file system']);
    expect(confined.denialSignatures).not.toContain('Operation not permitted');
    expect(confined.denialSignatures).not.toContain('Permission denied');
    expect(confined.runnerFailureRules).toEqual([{ fatalSignatures: ['bwrap: '] }]);
    expect(confined.backend).toBe(BWRAP_BACKEND_ID);
  });

  it('两次包装互不污染：策略随调用携带，后端不留跨调用状态', () => {
    const first = backend.confine(['/bin/echo'], readOnly).argv;
    const second = backend.confine(['/bin/echo'], writable).argv;
    const firstAgain = backend.confine(['/bin/echo'], readOnly).argv;

    expect(firstAgain).toEqual(first);
    expect(second).not.toEqual(first);
  });
});

/**
 * **5.1 的确定性替身**：用最小替身脚本冒充 bwrap，复现「非特权用户命名空间被禁用」的主机。
 *
 * 真 bwrap 在这类主机上的行为是：还没 exec 载荷就 `die()`，打印 `bwrap: ` 前缀的诊断并退出。
 * 功能探针必须把它读成失败——把「bwrap 存在」当成「限制生效」，是本阶段最贵的一种误报。
 */
const USERNS_DENIED =
  'bwrap: No permissions to creating new namespace, likely because the kernel does not allow non-privileged user namespaces.';

let base = '';
let disabledUserns = '';
let workingBwrap = '';
let marker = '';

function writeScript(file: string, body: string): void {
  fs.writeFileSync(file, body, { mode: 0o755 });
}

beforeAll(() => {
  base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'topos-bwrap-')));
  marker = path.join(base, 'payload-ran');

  // 用户命名空间被禁用：打印诊断后直接退出，**绝不 exec 载荷**。
  disabledUserns = path.join(base, 'bwrap-userns-disabled.sh');
  writeScript(disabledUserns, `#!/bin/sh\necho '${USERNS_DENIED}' >&2\nexit 1\n`);

  // 对照组：跳过所有 bwrap 选项，从 `--` 之后 exec 载荷——即命名空间可用的主机。
  workingBwrap = path.join(base, 'bwrap-working.sh');
  writeScript(
    workingBwrap,
    '#!/bin/sh\nwhile [ "$1" != "--" ]; do shift; done\nshift\nexec "$@"\n',
  );
});

afterAll(() => {
  if (base !== '') {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

function runConfined(
  execPath: string,
  argv: readonly string[],
): {
  exitCode: number | null;
  stderr: string;
} {
  const confined = createBwrapBackend({ host: linuxHost(), execPath }).confine(argv, readOnly);
  const [command, ...args] = confined.argv;
  const result = spawnSync(command ?? '', args, { encoding: 'utf8' });
  return { exitCode: result.status, stderr: result.stderr };
}

function rulesFor(execPath: string): ConfinedArgv {
  return createBwrapBackend({ host: linuxHost(), execPath }).confine(['/bin/true'], readOnly);
}

describe('exec/backends/bwrap 探针 · 用户命名空间被禁用', () => {
  it('探针必须失败而非误报成功：载荷根本没跑，结果被判为运行器失败', () => {
    const outcome = runConfined(disabledUserns, ['/usr/bin/touch', marker]);

    const attribution = classifyExecution(outcome, rulesFor(disabledUserns));
    expect(attribution.verdict).toBe('runner-failure');
    expect(attribution.evidence).toEqual([USERNS_DENIED]);
    // 「限制生效」与「运行器没起来」是两回事：载荷从未执行，因此不存在任何拒绝证据。
    expect(fs.existsSync(marker)).toBe(false);
  });

  it('命名空间可用的主机上，同一条最小命令成功——探针的成功侧不被规则误伤', () => {
    const outcome = runConfined(workingBwrap, ['/bin/echo', 'probe']);

    expect(outcome.exitCode).toBe(0);
    expect(classifyExecution(outcome, rulesFor(workingBwrap)).verdict).toBe('ordinary');
  });

  it('载荷以「无匹配」的非零退出码结束时不被判为运行器失败', () => {
    const haystack = path.join(base, 'haystack.txt');
    fs.writeFileSync(haystack, 'alpha\n');

    const outcome = runConfined(workingBwrap, ['/usr/bin/grep', 'zzzz-no-such-token', haystack]);

    expect(outcome.exitCode).toBe(1);
    expect(classifyExecution(outcome, rulesFor(workingBwrap)).verdict).toBe('ordinary');
  });
});
