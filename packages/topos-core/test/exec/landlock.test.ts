import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { BWRAP_EXEC_PATH, createBwrapBackend } from '@/exec/backends/bwrap';
import {
  LANDLOCK_ABI_DEGRADED_LINES,
  LANDLOCK_BACKEND_ID,
  LANDLOCK_FULL_ENFORCEMENT_ABI,
  LANDLOCK_LAUNCHER_PATH,
  createLandlockBackend,
} from '@/exec/backends/landlock';
import { classifyExecution } from '@/exec/classify';
import {
  createSandbox,
  isSandboxError,
  type SandboxHost,
  type SandboxPolicy,
} from '@/exec/sandbox';

import { stubHost } from './support';

/** 一台「装了 Landlock 启动器」的 Linux。 */
function linuxHost(overrides: Partial<SandboxHost> = {}): SandboxHost {
  return stubHost({
    platform: 'linux',
    tempDirs: ['/tmp'],
    isExecutable: (file: string) => file === LANDLOCK_LAUNCHER_PATH,
    ...overrides,
  });
}

const backend = createLandlockBackend({ host: linuxHost() });

const readOnly: SandboxPolicy = { mode: 'read-only', workspaceRoot: '/ws/files' };
const writable: SandboxPolicy = { mode: 'workspace-write', workspaceRoot: '/ws/files' };

describe('exec/backends/landlock 可用性', () => {
  it('Linux 且启动器可执行时才参与', () => {
    expect(backend.supports()).toBe(true);
    expect(backend.id).toBe(LANDLOCK_BACKEND_ID);
  });

  it('启动器缺失时该后端不参与，且不抛错——原生扩展可以缺失是设计前提', () => {
    const missing = createLandlockBackend({ host: linuxHost({ isExecutable: () => false }) });

    expect(missing.supports()).toBe(false);
  });

  it('非 Linux 主机上不参与', () => {
    const mac = createLandlockBackend({ host: linuxHost({ platform: 'darwin' }) });

    expect(mac.supports()).toBe(false);
  });

  it('启动器缺失不影响 bwrap 路径：链上的下一个后端照常被选中', () => {
    const host = stubHost({
      platform: 'linux',
      tempDirs: ['/tmp'],
      isExecutable: (file: string) => file === BWRAP_EXEC_PATH,
    });
    const sandbox = createSandbox({
      backends: [createLandlockBackend({ host }), createBwrapBackend({ host })],
    });

    const confined = sandbox.confine(['/bin/echo'], readOnly);

    expect(confined.backend).toBe('bwrap');
    expect(confined.argv[0]).toBe(BWRAP_EXEC_PATH);
  });

  it('启动器与 bwrap 都缺失时才 fail-closed，且错误里能看到试过谁', () => {
    const host = stubHost({ platform: 'linux', tempDirs: [], isExecutable: () => false });
    const sandbox = createSandbox({
      backends: [createLandlockBackend({ host }), createBwrapBackend({ host })],
    });

    let returned: unknown = 'never-assigned';
    try {
      returned = sandbox.confine(['/bin/echo'], readOnly);
    } catch (error) {
      expect(isSandboxError(error, 'SANDBOX_UNAVAILABLE')).toBe(true);
      expect((error as Error).message).toContain(LANDLOCK_BACKEND_ID);
    }
    expect(returned).toBe('never-assigned');
  });
});

describe('exec/backends/landlock 包装形态', () => {
  it('只读策略：只声明读根，一个可写根都不给', () => {
    const confined = backend.confine(['/bin/echo', '-n', 'hi'], readOnly);

    expect(confined.argv).toEqual([
      LANDLOCK_LAUNCHER_PATH,
      '--ro',
      '/',
      // 启动器契约里的 `--setenv NAME=VALUE`：固定语言环境是归因成立的前提（D6.1），
      // 不是可选加固，所以它与策略无关地恒定出现。
      '--setenv',
      'LC_ALL=C',
      '--setenv',
      'LC_MESSAGES=C',
      '--',
      '/bin/echo',
      '-n',
      'hi',
    ]);
  });

  it('工作区可写策略：工作区与临时区作为可写根传给启动器', () => {
    const confined = backend.confine(['/bin/echo'], writable);

    expect(confined.argv).toEqual([
      LANDLOCK_LAUNCHER_PATH,
      '--ro',
      '/',
      '--rw',
      '/ws/files',
      '--rw',
      '/tmp',
      '--setenv',
      'LC_ALL=C',
      '--setenv',
      'LC_MESSAGES=C',
      '--',
      '/bin/echo',
    ]);
  });

  it('临时区来自宿主事实：宿主没有临时区时可写根里就没有它', () => {
    const bare = createLandlockBackend({ host: linuxHost({ tempDirs: [] }) });

    expect(bare.confine(['/bin/echo'], writable).argv).not.toContain('/tmp');
  });

  it('词汇表只管文件效果：不出现网络相关参数', () => {
    const argv = backend.confine(['/bin/echo'], writable).argv;

    expect(argv.filter((arg) => arg.includes('net'))).toEqual([]);
  });
});

describe('exec/backends/landlock 执行完整性', () => {
  it('较旧 ABI 报告 partial：ABI 3 之前没有截断权限，只读承诺挡不住 truncate', () => {
    for (const abi of [1, 2]) {
      const old = createLandlockBackend({ host: linuxHost(), abi });

      expect(old.confine(['/bin/echo'], readOnly).enforcement).toBe('partial');
    }
  });

  it('ABI 达到阈值时报告 full', () => {
    const modern = createLandlockBackend({ host: linuxHost(), abi: LANDLOCK_FULL_ENFORCEMENT_ABI });

    expect(modern.confine(['/bin/echo'], readOnly).enforcement).toBe('full');
    expect(modern.confine(['/bin/echo'], writable).enforcement).toBe('full');
  });

  it('ABI 未知时报告 partial——无法证明完整就不许声称完整', () => {
    expect(backend.confine(['/bin/echo'], readOnly).enforcement).toBe('partial');
  });
});

describe('exec/backends/landlock 归因规则数据', () => {
  it('拒绝方言只有 Landlock 自己的 EACCES 文本，不并入别的后端方言', () => {
    const confined = backend.confine(['/bin/echo'], readOnly);

    expect(confined.denialSignatures).toEqual(['Permission denied']);
    expect(confined.denialSignatures).not.toContain('Read-only file system');
    expect(confined.denialSignatures).not.toContain('Operation not permitted');
  });

  it('运行器失败规则：固定退出码闸门 + 致命签名 + 良性整行', () => {
    const confined = backend.confine(['/bin/echo'], readOnly);

    expect(confined.runnerFailureRules).toEqual([
      {
        allowedExitCodes: [125],
        fatalSignatures: ['topos-landlock: '],
        informationalLines: LANDLOCK_ABI_DEGRADED_LINES,
      },
    ]);
  });

  it('良性提示与致命签名共享前缀——正因如此才必须按整行精确相等先剔除', () => {
    const rules = backend.confine(['/bin/echo'], readOnly).runnerFailureRules[0];

    expect(LANDLOCK_ABI_DEGRADED_LINES.length).toBeGreaterThan(0);
    for (const line of LANDLOCK_ABI_DEGRADED_LINES) {
      expect(line.startsWith('topos-landlock: ')).toBe(true);
      expect(rules?.fatalSignatures.some((signature) => line.includes(signature))).toBe(true);
    }
  });
});

/**
 * **5.5 的最小替身脚本**：打印良性提示后 exec 载荷。
 *
 * 这正是 design D6 记录的那个真实故障的形态，且用的是 Landlock 后端**自己声明的**
 * 规则数据（而不是测试里另写一份），因此它锁住的是产品规则本身的回归。
 */
let base = '';
let benignLauncher = '';
let fatalLauncher = '';
let sloppyLauncher = '';
let haystack = '';

const BENIGN = LANDLOCK_ABI_DEGRADED_LINES[0] ?? '';
const FATAL = 'topos-landlock: failed to apply landlock ruleset';

function writeScript(file: string, body: string): void {
  fs.writeFileSync(file, body, { mode: 0o755 });
}

function classify(launcher: string, payload: readonly string[]) {
  const confined = createLandlockBackend({ host: linuxHost(), execPath: launcher }).confine(
    payload,
    readOnly,
  );
  const [command, ...args] = confined.argv;
  const result = spawnSync(command ?? '', args, { encoding: 'utf8' });
  return {
    exitCode: result.status,
    attribution: classifyExecution({ exitCode: result.status, stderr: result.stderr }, confined),
  };
}

beforeAll(() => {
  base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'topos-landlock-')));
  haystack = path.join(base, 'haystack.txt');
  fs.writeFileSync(haystack, 'alpha\nbeta\n');

  const skipFlags = 'while [ "$1" != "--" ]; do shift; done\nshift\n';

  // 较旧 ABI：每次执行前打印一行良性提示，随后 exec 载荷。
  benignLauncher = path.join(base, 'launcher-old-abi.sh');
  writeScript(benignLauncher, `#!/bin/sh\necho '${BENIGN}' >&2\n${skipFlags}exec "$@"\n`);

  // 真的失败：良性提示之后再打一行致命行，并以约定的 125 退出。
  fatalLauncher = path.join(base, 'launcher-broken.sh');
  writeScript(fatalLauncher, `#!/bin/sh\necho '${BENIGN}' >&2\necho '${FATAL}' >&2\nexit 125\n`);

  // 良性行带尾随空格：规则按未经修剪的整行比较，故意漏掉它（D7 明确选择的保守侧）。
  sloppyLauncher = path.join(base, 'launcher-sloppy.sh');
  writeScript(sloppyLauncher, `#!/bin/sh\necho '${BENIGN} ' >&2\nexit 125\n`);
});

afterAll(() => {
  if (base !== '') {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

describe('exec/backends/landlock 归因 · 真实子进程', () => {
  it('良性提示 + 载荷以「无匹配」的退出码 1 结束 → 不是运行器失败', () => {
    const { exitCode, attribution } = classify(benignLauncher, [
      '/usr/bin/grep',
      'zzzz-no-such-token',
      haystack,
    ]);

    expect(exitCode).toBe(1);
    expect(attribution.stderr).toContain(BENIGN);
    expect(attribution.verdict).toBe('ordinary');
    expect(attribution.evidence).toEqual([]);
  });

  it('良性提示 + 载荷成功 → 普通结果，原始 stderr 一字不改地带回', () => {
    const { exitCode, attribution } = classify(benignLauncher, [
      '/usr/bin/grep',
      'alpha',
      haystack,
    ]);

    expect(exitCode).toBe(0);
    expect(attribution.verdict).toBe('ordinary');
    expect(attribution.stderr).toBe(`${BENIGN}\n`);
  });

  it('载荷自己以 125 退出、stderr 只有那行良性提示 → 仍不是运行器失败', () => {
    // 退出码闸门在这里帮不上忙（125 正是闸门放行的码），唯一挡住误报的是
    // 「按整行精确相等剔除良性提示」。这条用例专门钉住那一步。
    const { exitCode, attribution } = classify(benignLauncher, ['/bin/sh', '-c', 'exit 125']);

    expect(exitCode).toBe(125);
    expect(attribution.stderr).toBe(`${BENIGN}\n`);
    expect(attribution.verdict).toBe('ordinary');
    expect(attribution.evidence).toEqual([]);
  });

  it('致命行 + 约定的退出码 125 → 运行器失败，证据里只有致命行', () => {
    const { exitCode, attribution } = classify(fatalLauncher, ['/usr/bin/grep', 'alpha', haystack]);

    expect(exitCode).toBe(125);
    expect(attribution.verdict).toBe('runner-failure');
    expect(attribution.evidence).toEqual([FATAL]);
  });

  it('良性行带尾随空格时不被剔除，退化为误报运行器失败——保守侧是刻意的', () => {
    const { attribution } = classify(sloppyLauncher, ['/bin/true']);

    expect(attribution.verdict).toBe('runner-failure');
    expect(attribution.evidence).toEqual([`${BENIGN} `]);
  });
});
