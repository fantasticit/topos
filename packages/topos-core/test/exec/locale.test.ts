import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createBwrapBackend } from '@/exec/backends/bwrap';
import { createLandlockBackend } from '@/exec/backends/landlock';
import { createSeatbeltBackend } from '@/exec/backends/seatbelt';
import { createWindowsAclBackend } from '@/exec/backends/windows-acl';
import { classifyExecution } from '@/exec/classify';
import { CONFINED_LOCALE_ENV, POSIX_ENV_EXEC_PATH } from '@/exec/locale';
import type { ConfinedArgv, SandboxBackend, SandboxHost, SandboxPolicy } from '@/exec/sandbox';

import { stubHost } from './support';

/**
 * design D6.1：**受限进程必须以固定语言环境启动**。
 *
 * 整套 stderr 归因建立在匹配英文诊断文本之上，而 `strerror()` 按语言环境返回本地化
 * 消息——中文系统上 `Permission denied` 变成「权限不够」，拒绝方言与致命签名**同时**
 * 失效，这台机器上的归因能力整体归零。本文件先证明这个失效是真的（对照组），
 * 再证明注入之后归因重新成立。
 *
 * 三个 POSIX 后端的注入点各不相同，因为机制不同：Seatbelt 没有设环境变量的选项，
 * 只能在**外层**用 `env(1)` 包一层；bwrap 有原生的 `--setenv`；两个自研启动器
 * （Landlock / Windows）由我们自己定契约。
 */
const LAUNCHER = 'C:\\Program Files\\Topos\\node.exe';

function hostWith(platform: string, execPath: string): SandboxHost {
  return stubHost({
    platform,
    tempDirs: [],
    isExecutable: (file: string) => file === execPath,
  });
}

const readOnly: SandboxPolicy = { mode: 'read-only', workspaceRoot: '/ws' };

/** `--` 之后的载荷。**一个字都不许被改写**——注入语言环境不是重写命令行的许可。 */
function payloadOf(confined: ConfinedArgv): readonly string[] {
  return confined.argv.slice(confined.argv.indexOf('--') + 1);
}

describe('exec/locale · 固定语言环境的词汇表', () => {
  it('只固定语言消息相关的两个变量，且值恒为 C', () => {
    expect(CONFINED_LOCALE_ENV.map(([name, value]) => `${name}=${value}`)).toEqual([
      'LC_ALL=C',
      'LC_MESSAGES=C',
    ]);
  });
});

describe('exec/locale · 三平台后端都在包装时注入', () => {
  const seatbelt = createSeatbeltBackend({
    host: hostWith('darwin', '/usr/bin/sandbox-exec'),
    execPath: '/usr/bin/sandbox-exec',
  });
  const bwrap = createBwrapBackend({ host: hostWith('linux', '/usr/bin/bwrap') });
  const landlock = createLandlockBackend({
    host: hostWith('linux', '/usr/local/libexec/topos-landlock'),
  });
  const windows = createWindowsAclBackend({
    // 临时区非空：Windows 后端要一个临时区根交给 runner（它在下面开私有子目录）。
    host: stubHost({
      platform: 'win32',
      tempDirs: ['C:\\Temp'],
      isExecutable: (file: string) => file === LAUNCHER,
    }),
    launcherArgv: [LAUNCHER, 'runner.js'],
  });

  it('Seatbelt 在最外层用 env(1) 包一层——sandbox-exec 自己没有设环境变量的选项', () => {
    const confined = seatbelt.confine(['/bin/echo', 'hi'], readOnly);

    expect(confined.argv.slice(0, 3)).toEqual([POSIX_ENV_EXEC_PATH, 'LC_ALL=C', 'LC_MESSAGES=C']);
    // 包在外层而不是内层：sandbox-exec 自己的 `execvp() ... : <strerror>` 一并被固定。
    expect(confined.argv[3]).toBe('/usr/bin/sandbox-exec');
    expect(payloadOf(confined)).toEqual(['/bin/echo', 'hi']);
  });

  it('bwrap 用原生的 --setenv，不必再依赖外部的 env(1)', () => {
    const confined = bwrap.confine(['/bin/echo', 'hi'], readOnly);
    const argv = [...confined.argv];

    expect(argv.slice(argv.indexOf('--setenv'), argv.indexOf('--setenv') + 6)).toEqual([
      '--setenv',
      'LC_ALL',
      'C',
      '--setenv',
      'LC_MESSAGES',
      'C',
    ]);
    expect(argv.indexOf('--setenv')).toBeLessThan(argv.indexOf('--'));
    expect(payloadOf(confined)).toEqual(['/bin/echo', 'hi']);
  });

  it('Landlock 启动器按 `--setenv NAME=VALUE` 契约接收，且在 `--` 之前', () => {
    const confined = landlock.confine(['/bin/echo', 'hi'], readOnly);
    const argv = [...confined.argv];

    expect(argv.slice(argv.indexOf('--setenv'), argv.indexOf('--setenv') + 4)).toEqual([
      '--setenv',
      'LC_ALL=C',
      '--setenv',
      'LC_MESSAGES=C',
    ]);
    expect(argv.indexOf('--setenv')).toBeLessThan(argv.indexOf('--'));
    expect(payloadOf(confined)).toEqual(['/bin/echo', 'hi']);
  });

  /**
   * **Windows 是例外，而且是有意的**（`topos-windows-runnable` D-W6）。
   *
   * 被消费的那个受限令牌 runner 把自己的环境原样传给子进程，命令行上没有
   * `--setenv`。硬发一个它不认识的选项只会让它以「未知参数」失败。语言环境因此
   * 改由 `buildAgentProcessEnv` 放进交给运行器的那张表——效果相同，少一处方言。
   */
  it('Windows 不在 argv 里注入语言环境——那个 runner 没有这个选项', () => {
    const confined = windows.confine(['git.exe', 'status'], readOnly);

    expect([...confined.argv]).not.toContain('--setenv');
    expect(payloadOf(confined)).toEqual(['git.exe', 'status']);
  });

  it('两种受限模式都注入——语言环境与可写边界无关', () => {
    // Windows 不在列：它的语言环境走环境表，不走 argv（见上一条）。
    const backends: readonly SandboxBackend[] = [seatbelt, bwrap, landlock];
    const writable: SandboxPolicy = { mode: 'workspace-write', workspaceRoot: '/ws' };

    for (const backend of backends) {
      for (const policy of [readOnly, writable]) {
        const joined = backend.confine(['/bin/echo'], policy).argv.join('\u0000');

        expect(joined).toContain('LC_ALL');
        expect(joined).toContain('LC_MESSAGES');
      }
    }
  });
});

/**
 * 本地化主机上的归因：**用真实子进程复现**。
 *
 * 载荷脚本按 `$LC_ALL` 决定打印英文还是中文诊断，正是 glibc / CRT 的 `strerror()`
 * 在中文系统上的行为。宿主环境显式设成 `zh_CN.UTF-8`，因此不注入就一定是中文。
 */
let base = '';
let payload = '';
let stubSandboxExec = '';
let stubBwrap = '';
let stubLandlock = '';

const LOCALIZED_ENV = { ...process.env, LANG: 'zh_CN.UTF-8', LC_ALL: 'zh_CN.UTF-8' };

/** 英文诊断 → 各后端方言；中文诊断 → 谁都匹配不上。 */
const DIALECTS = {
  seatbelt: {
    english: 'touch: /ws/x: Operation not permitted',
    localized: 'touch: /ws/x: 不允许的操作',
  },
  bwrap: {
    english: 'touch: /ws/x: Read-only file system',
    localized: 'touch: /ws/x: 只读文件系统',
  },
  landlock: { english: 'touch: /ws/x: Permission denied', localized: 'touch: /ws/x: 权限不够' },
} as const;

function writeScript(file: string, body: string): void {
  fs.writeFileSync(file, body, { mode: 0o755 });
}

/** 跳到 `--` 之后 exec 载荷。冒充「不认识 --setenv 也要能跑」的启动器。 */
const SKIP_TO_PAYLOAD = 'while [ "$1" != "--" ]; do shift; done\nshift\n';

beforeAll(() => {
  base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'topos-locale-')));

  payload = path.join(base, 'payload.sh');
  writeScript(
    payload,
    '#!/bin/sh\nif [ "$LC_ALL" = "C" ]; then echo "$1" >&2; else echo "$2" >&2; fi\nexit 1\n',
  );

  // 冒充 sandbox-exec：它不认识任何环境变量选项，语言环境只能由外层的 env(1) 决定。
  stubSandboxExec = path.join(base, 'sandbox-exec.sh');
  writeScript(stubSandboxExec, `#!/bin/sh\n${SKIP_TO_PAYLOAD}exec "$@"\n`);

  // 冒充 bwrap：`--setenv NAME VALUE` 两个 token。
  stubBwrap = path.join(base, 'bwrap.sh');
  writeScript(
    stubBwrap,
    '#!/bin/sh\nwhile [ "$1" != "--" ]; do\n' +
      '  if [ "$1" = "--setenv" ]; then shift; name=$1; shift; eval "export $name=\\"\\$1\\""; fi\n' +
      '  shift\ndone\nshift\nexec "$@"\n',
  );

  // 冒充 topos-landlock：`--setenv NAME=VALUE` 单个 token。
  stubLandlock = path.join(base, 'topos-landlock.sh');
  writeScript(
    stubLandlock,
    '#!/bin/sh\nwhile [ "$1" != "--" ]; do\n' +
      '  if [ "$1" = "--setenv" ]; then shift; export "$1"; fi\n' +
      '  shift\ndone\nshift\nexec "$@"\n',
  );
});

afterAll(() => {
  if (base !== '') {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

function runLocalized(argv: readonly string[]): { exitCode: number | null; stderr: string } {
  const [command, ...args] = argv;
  const result = spawnSync(command ?? '', args, { encoding: 'utf8', env: LOCALIZED_ENV });
  return { exitCode: result.status, stderr: result.stderr };
}

function payloadArgv(dialect: { english: string; localized: string }): readonly string[] {
  return [payload, dialect.english, dialect.localized];
}

describe('exec/locale · 本地化主机上归因仍然成立', () => {
  it('对照组：不注入语言环境时，中文诊断让拒绝判定整体归零', () => {
    const rules = createBwrapBackend({
      host: hostWith('linux', stubBwrap),
      execPath: stubBwrap,
    }).confine(['/bin/true'], readOnly);
    // 直接跑载荷（不经接缝包装）：这正是「部署环境恰好不是英文」的主机形态。
    const outcome = runLocalized(payloadArgv(DIALECTS.bwrap));

    expect(outcome.stderr).toContain(DIALECTS.bwrap.localized);
    // 沙箱明明拦住了写入，上层却判不出这是一次拒绝——归因能力归零。
    expect(classifyExecution(outcome, rules).verdict).toBe('ordinary');
  });

  it.skipIf(!fs.existsSync(POSIX_ENV_EXEC_PATH))(
    'Seatbelt：外层的 env(1) 压过宿主的 zh_CN，拒绝方言重新命中',
    () => {
      const backend = createSeatbeltBackend({
        host: hostWith('darwin', stubSandboxExec),
        execPath: stubSandboxExec,
      });
      const confined = backend.confine(payloadArgv(DIALECTS.seatbelt), readOnly);

      const outcome = runLocalized(confined.argv);

      expect(outcome.stderr).toContain(DIALECTS.seatbelt.english);
      expect(outcome.stderr).not.toContain(DIALECTS.seatbelt.localized);
      const attribution = classifyExecution(outcome, confined);
      expect(attribution.verdict).toBe('denied');
      expect(attribution.evidence).toEqual([DIALECTS.seatbelt.english]);
    },
  );

  it('bwrap：--setenv 压过宿主的 zh_CN，拒绝方言重新命中', () => {
    const backend = createBwrapBackend({ host: hostWith('linux', stubBwrap), execPath: stubBwrap });
    const confined = backend.confine(payloadArgv(DIALECTS.bwrap), readOnly);

    const outcome = runLocalized(confined.argv);

    expect(outcome.stderr).toContain(DIALECTS.bwrap.english);
    expect(outcome.stderr).not.toContain(DIALECTS.bwrap.localized);
    const attribution = classifyExecution(outcome, confined);
    expect(attribution.verdict).toBe('denied');
    expect(attribution.evidence).toEqual([DIALECTS.bwrap.english]);
  });

  it('Landlock：启动器按契约设置环境变量，拒绝方言重新命中', () => {
    const backend = createLandlockBackend({
      host: hostWith('linux', stubLandlock),
      execPath: stubLandlock,
    });
    const confined = backend.confine(payloadArgv(DIALECTS.landlock), readOnly);

    const outcome = runLocalized(confined.argv);

    expect(outcome.stderr).toContain(DIALECTS.landlock.english);
    expect(outcome.stderr).not.toContain(DIALECTS.landlock.localized);
    const attribution = classifyExecution(outcome, confined);
    expect(attribution.verdict).toBe('denied');
    expect(attribution.evidence).toEqual([DIALECTS.landlock.english]);
  });

  it('注入语言环境不改写载荷：参数原样透传给受限进程', () => {
    const backend = createLandlockBackend({
      host: hostWith('linux', stubLandlock),
      execPath: stubLandlock,
    });
    const confined = backend.confine(payloadArgv(DIALECTS.landlock), readOnly);

    expect(payloadOf(confined)).toEqual(payloadArgv(DIALECTS.landlock));
  });
});
