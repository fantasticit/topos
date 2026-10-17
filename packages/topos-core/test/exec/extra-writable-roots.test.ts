import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { BWRAP_EXEC_PATH, createBwrapBackend } from '@/exec/backends/bwrap';
import { LANDLOCK_LAUNCHER_PATH, createLandlockBackend } from '@/exec/backends/landlock';
import { createSeatbeltBackend } from '@/exec/backends/seatbelt';
import { createWindowsAclBackend } from '@/exec/backends/windows-acl';
import { classifyExecution } from '@/exec/classify';
import { resolveSandboxPolicy } from '@/exec/policy';
import {
  createSandbox,
  isSandboxError,
  writableRootsFor,
  type SandboxHost,
  type SandboxPolicy,
} from '@/exec/sandbox';
import { createNodePathResolver, createNodeSandboxHost } from '@/node';

import { stubBackend, stubHost } from './support';

/**
 * design D2 / spec「额外可写根经策略声明」。
 *
 * 受限的派生运行需要**自己的状态目录**可写。这件事只能由策略显式声明——
 * 靠 `sessionId` 让后端自己推断是不可能的：一个 id 告诉不了后端该放行哪个目录，
 * 而「后端自己去猜」正是一条谁都审不动的放宽路径。
 */
const STATE_DIR = '/var/topos/agents/sub-7';
const OTHER_DIR = '/var/topos/agents/sub-8';

function linuxHost(execPath: string, overrides: Partial<SandboxHost> = {}): SandboxHost {
  return stubHost({
    platform: 'linux',
    tempDirs: ['/tmp'],
    isExecutable: (file: string) => file === execPath,
    ...overrides,
  });
}

const WINDOWS_LAUNCHER = 'C:\\Program Files\\Topos\\node.exe';

const seatbelt = createSeatbeltBackend({ host: stubHost() });
const bwrap = createBwrapBackend({ host: linuxHost(BWRAP_EXEC_PATH) });
const landlock = createLandlockBackend({ host: linuxHost(LANDLOCK_LAUNCHER_PATH) });
const windows = createWindowsAclBackend({
  host: stubHost({
    platform: 'win32',
    tempDirs: ['C:\\Temp'],
    isExecutable: (file: string) => file === WINDOWS_LAUNCHER,
  }),
  launcherArgv: [WINDOWS_LAUNCHER, 'runner.js'],
});

const readOnly: SandboxPolicy = { mode: 'read-only', workspaceRoot: '/ws' };
const writable: SandboxPolicy = { mode: 'workspace-write', workspaceRoot: '/ws' };

describe('exec/sandbox · 策略的可写根解读', () => {
  const host = stubHost({ tempDirs: ['/private/tmp'] });

  it('read-only 只放行显式声明的额外可写根，工作区与临时区一概不放行', () => {
    const roots = writableRootsFor({ ...readOnly, extraWritableRoots: [STATE_DIR] }, host);

    expect(roots).toEqual([STATE_DIR]);
  });

  it('workspace-write 在工作区与临时区之外追加额外可写根，顺序稳定', () => {
    const roots = writableRootsFor({ ...writable, extraWritableRoots: [STATE_DIR] }, host);

    expect(roots).toEqual(['/ws', '/private/tmp', STATE_DIR]);
  });

  it('与工作区或临时区重合的额外根不重复出现——同一个边界不该在授权表里写两遍', () => {
    const roots = writableRootsFor(
      { ...writable, extraWritableRoots: ['/ws', '/private/tmp', STATE_DIR, STATE_DIR] },
      host,
    );

    expect(roots).toEqual(['/ws', '/private/tmp', STATE_DIR]);
  });

  it('没声明额外根时行为与本阶段之前完全一致', () => {
    expect(writableRootsFor(readOnly, host)).toEqual([]);
    expect(writableRootsFor(writable, host)).toEqual(['/ws', '/private/tmp']);
  });
});

describe('exec/backends · 额外可写根落进每个后端的授权表', () => {
  it('Seatbelt：额外根出现在放行表里，只读策略下也只放行它', () => {
    const profile =
      seatbelt.confine(['/bin/echo'], { ...readOnly, extraWritableRoots: [STATE_DIR] }).argv[5] ??
      '';

    expect(profile).toContain(`(allow file-write* (subpath "${STATE_DIR}"))`);
    expect(profile).toContain('(deny file-write*)');
    expect(profile).not.toContain('(subpath "/ws")');
    expect(profile).not.toContain('(subpath "/private/tmp")');
  });

  it('bwrap：额外根是一条读写绑定，且落在只读根之后', () => {
    const argv = [
      ...bwrap.confine(['/bin/echo'], { ...readOnly, extraWritableRoots: [STATE_DIR] }).argv,
    ];

    expect(argv.slice(0, 9)).toEqual([
      BWRAP_EXEC_PATH,
      '--ro-bind',
      '/',
      '/',
      '--dev-bind',
      '/dev/null',
      '/dev/null',
      '--bind',
      STATE_DIR,
    ]);
    expect(argv).not.toContain('/ws');
    expect(argv).not.toContain('/tmp');
  });

  it('Landlock：额外根作为 --rw 传给启动器', () => {
    const argv = [
      ...landlock.confine(['/bin/echo'], { ...readOnly, extraWritableRoots: [STATE_DIR] }).argv,
    ];

    expect(argv.slice(0, 5)).toEqual([LANDLOCK_LAUNCHER_PATH, '--ro', '/', '--rw', STATE_DIR]);
    expect(argv).not.toContain('/ws');
  });

  it('Windows：只读派生运行只把显式交付目录交给多目录启动器', () => {
    const argv = windows.confine(['git.exe'], {
      ...readOnly,
      extraWritableRoots: ['C:\\ws\\out', 'C:\\ws\\drafts'],
    }).argv;

    expect(argv).toContain('--writable');
    expect(argv).toContain('C:\\ws\\out');
    expect(argv).toContain('C:\\ws\\drafts');
    const writableValues = argv.flatMap((value, index) =>
      value === '--writable' ? [argv[index + 1]] : [],
    );
    expect(writableValues).toEqual(['C:\\ws\\out', 'C:\\ws\\drafts']);
  });

  it('Windows：没有额外根时照常包装', () => {
    const argv = [...windows.confine(['git.exe'], readOnly).argv];

    expect(argv.slice(0, 4)).toEqual([WINDOWS_LAUNCHER, 'runner.js', '--mode', 'read-only']);
  });

  it('声明的额外根之外的目录不会被放行——放行表是白名单而不是提示', () => {
    const argv = bwrap.confine(['/bin/echo'], {
      ...writable,
      extraWritableRoots: [STATE_DIR],
    }).argv;

    expect(argv).toContain(STATE_DIR);
    expect(argv).not.toContain(OTHER_DIR);
  });
});

describe('exec/sandbox · 额外可写根必须显式声明，不许从会话标识推断', () => {
  it('只给 sessionId 不改变任何可写边界', () => {
    const withSession = bwrap.confine(['/bin/echo'], { ...writable, sessionId: 'sub-7' });
    const without = bwrap.confine(['/bin/echo'], writable);

    expect(withSession.argv).toEqual(without.argv);
  });

  it('后端拿到的额外根一字不差地来自策略，接缝不加工也不补充', () => {
    const calls: SandboxPolicy[] = [];
    const sandbox = createSandbox({ backends: [stubBackend({ id: 'seatbelt', calls })] });

    sandbox.confine(['/bin/echo'], { ...writable, extraWritableRoots: [STATE_DIR] });

    expect(calls.map((entry) => entry.extraWritableRoots)).toEqual([[STATE_DIR]]);
  });
});

describe('exec/sandbox · 额外可写根的校验与 fail-closed', () => {
  const sandbox = createSandbox({ backends: [stubBackend({ id: 'seatbelt' })] });

  function caught(action: () => unknown): unknown {
    try {
      action();
      return null;
    } catch (error) {
      return error;
    }
  }

  it('相对路径与含 .. 的路径一律拒绝——那意味着调用方跳过了策略解析', () => {
    const relative = caught(() =>
      sandbox.confine(['/bin/echo'], { ...writable, extraWritableRoots: ['state'] }),
    );
    const dotted = caught(() =>
      sandbox.confine(['/bin/echo'], { ...writable, extraWritableRoots: ['/var/../etc'] }),
    );

    expect(isSandboxError(relative, 'INVALID_WRITABLE_ROOT')).toBe(true);
    expect(isSandboxError(dotted, 'INVALID_WRITABLE_ROOT')).toBe(true);
  });

  it('文件系统根不得作为额外可写根：那会让 enforcement 仍报 full 的执行实际不受限', () => {
    let returned: unknown = 'never-assigned';
    const error = caught(() => {
      returned = sandbox.confine(['/bin/echo'], {
        ...readOnly,
        extraWritableRoots: [path.parse(process.cwd()).root],
      });
    });

    expect(isSandboxError(error, 'INVALID_WRITABLE_ROOT')).toBe(true);
    expect(returned).toBe('never-assigned');
  });

  it('坏的额外根在选后端之前就被拦下，不会先返回一条半成品命令行', () => {
    const calls: SandboxPolicy[] = [];
    const chain = createSandbox({ backends: [stubBackend({ id: 'seatbelt', calls })] });

    caught(() => chain.confine(['/bin/echo'], { ...writable, extraWritableRoots: ['state'] }));

    expect(calls).toEqual([]);
  });
});

/**
 * 额外可写根同样要**先 realpath 再词法规范化**——与 `workspaceRoot` 一个待遇。
 * 顺序颠倒时，含 `symlink/..` 的状态目录会被解析成错误的目录，形成绕过。
 */
let base = '';

const resolver = createNodePathResolver();

beforeAll(() => {
  base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'topos-extra-roots-')));
  fs.mkdirSync(path.join(base, 'real', 'deep'), { recursive: true });
  fs.symlinkSync(path.join(base, 'real', 'deep'), path.join(base, 'link'), 'dir');
});

afterAll(() => {
  if (base !== '') {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

describe('exec/policy · 额外可写根的解析', () => {
  it('含 symlink/.. 的额外根解析到软链目标的父目录，而不是词法拼出来的目录', () => {
    const resolved = resolveSandboxPolicy({
      workspaceRoot: base,
      extraWritableRoots: [[base, 'link', '..'].join(path.sep)],
      resolver,
      deploymentMode: 'read-only',
    });

    expect(resolved.policy.extraWritableRoots).toEqual([path.join(base, 'real')]);
  });

  it('相对的额外根按基准目录解析，解析结果可直接喂给接缝', () => {
    const resolved = resolveSandboxPolicy({
      workspaceRoot: base,
      extraWritableRoots: ['real/deep'],
      base,
      resolver,
      deploymentMode: 'workspace-write',
    });
    const calls: SandboxPolicy[] = [];
    const sandbox = createSandbox({ backends: [stubBackend({ id: 'seatbelt', calls })] });

    // 解析出来的根必须直接过得了接缝的校验，否则边界判定会在 provider 里再被拒一次。
    sandbox.confine(['/bin/echo'], resolved.policy as SandboxPolicy);

    expect(resolved.policy.extraWritableRoots).toEqual([path.join(base, 'real', 'deep')]);
    expect(calls.map((entry) => entry.extraWritableRoots)).toEqual([
      [path.join(base, 'real', 'deep')],
    ]);
  });

  it('没声明额外根时策略里就没有这个字段，不是一个空数组', () => {
    const resolved = resolveSandboxPolicy({
      workspaceRoot: base,
      resolver,
      deploymentMode: 'read-only',
    });

    expect('extraWritableRoots' in resolved.policy).toBe(false);
  });

  it('工作区内声明的派生落点在装配后被替换成逃逸软链时拒绝授权', async () => {
    const workspace = fs.realpathSync.native(
      fs.mkdtempSync(path.join(base, 'delegated-workspace-')),
    );
    const outside = fs.realpathSync.native(fs.mkdtempSync(path.join(base, 'delegated-outside-')));
    const landing = path.join(workspace, 'out');
    fs.mkdirSync(landing);

    fs.rmSync(landing, { recursive: true });
    fs.symlinkSync(outside, landing, 'dir');

    const resolved = resolveSandboxPolicy({
      workspaceRoot: workspace,
      extraWritableRoots: [landing, outside],
      workspaceConstrainedWritableRoots: [landing],
      workspaceConstrainedRootIdentity: workspace,
      resolver,
      deploymentMode: 'read-only',
    });

    expect(resolved.policy.extraWritableRoots).toEqual([outside]);
    expect(resolved.policy.workspaceConstrainedWritableRoots).toBeUndefined();
  });

  it('重复的受约束落点不会在第一次拒绝后把后续项降级成普通额外根', () => {
    const workspace = fs.realpathSync.native(
      fs.mkdtempSync(path.join(base, 'duplicate-constrained-workspace-')),
    );
    const outside = fs.realpathSync.native(
      fs.mkdtempSync(path.join(base, 'duplicate-constrained-outside-')),
    );
    const landing = path.join(workspace, 'out');
    fs.mkdirSync(landing);
    fs.rmSync(landing, { recursive: true });
    fs.symlinkSync(outside, landing, 'dir');

    const resolved = resolveSandboxPolicy({
      workspaceRoot: workspace,
      extraWritableRoots: [landing, landing],
      workspaceConstrainedWritableRoots: [landing],
      workspaceConstrainedRootIdentity: workspace,
      resolver,
      deploymentMode: 'read-only',
    });

    expect(resolved.policy.extraWritableRoots).toBeUndefined();
    expect(resolved.policy.workspaceConstrainedWritableRoots).toBeUndefined();
  });

  it('安全的受约束落点重复声明时只产生一份授权', () => {
    const workspace = fs.realpathSync.native(
      fs.mkdtempSync(path.join(base, 'duplicate-safe-workspace-')),
    );
    const landing = path.join(workspace, 'out');
    fs.mkdirSync(landing);

    const resolved = resolveSandboxPolicy({
      workspaceRoot: workspace,
      extraWritableRoots: [landing, landing],
      workspaceConstrainedWritableRoots: [landing],
      workspaceConstrainedRootIdentity: workspace,
      resolver,
      deploymentMode: 'read-only',
    });

    expect(resolved.policy.extraWritableRoots).toEqual([landing]);
    expect(resolved.policy.workspaceConstrainedWritableRoots).toEqual([landing]);
  });

  it('受约束子集不是冻结的 canonical 身份时 fail-closed，不静默降成普通额外根', () => {
    const workspace = fs.realpathSync.native(
      fs.mkdtempSync(path.join(base, 'canonical-workspace-')),
    );
    const landing = path.join(workspace, 'out');
    fs.mkdirSync(landing);

    const resolved = resolveSandboxPolicy({
      workspaceRoot: workspace,
      extraWritableRoots: [landing],
      workspaceConstrainedWritableRoots: ['out'],
      workspaceConstrainedRootIdentity: workspace,
      base: workspace,
      resolver,
      deploymentMode: 'read-only',
    });

    expect(resolved.policy.extraWritableRoots).toBeUndefined();
    expect(resolved.policy.workspaceConstrainedWritableRoots).toBeUndefined();
  });

  it('创建后、首次策略解析前工作区根被替换时不授权原 owner 落点', () => {
    const workspace = fs.realpathSync.native(
      fs.mkdtempSync(path.join(base, 'identity-workspace-')),
    );
    const parked = path.join(base, 'identity-workspace-parked');
    const outside = path.join(base, 'identity-outside');
    const landing = path.join(workspace, 'out');
    fs.mkdirSync(landing);
    fs.mkdirSync(path.join(outside, 'out'), { recursive: true });
    fs.renameSync(workspace, parked);
    fs.symlinkSync(outside, workspace, 'dir');

    const resolved = resolveSandboxPolicy({
      workspaceRoot: workspace,
      extraWritableRoots: [landing],
      workspaceConstrainedWritableRoots: [landing],
      workspaceConstrainedRootIdentity: workspace,
      resolver,
      deploymentMode: 'read-only',
    });

    expect(resolved.policy.extraWritableRoots).toBeUndefined();
    expect(resolved.policy.workspaceConstrainedWritableRoots).toBeUndefined();
  });
});

/**
 * **真内核用例**（macOS）：`read-only` 加一个额外可写根时，那个目录真的写得进去，
 * 而工作区仍然写不进去。非 macOS 主机自动跳过——上面的确定性替身已经把规则钉住了。
 */
const nodeHost = createNodeSandboxHost();
const kernelBackend = createSeatbeltBackend({ host: { ...nodeHost, tempDirs: [] } });
const onMac = kernelBackend.supports();

describe.skipIf(!onMac)('exec/backends/seatbelt · 额外可写根 · 真内核', () => {
  it('read-only + 额外可写根：状态目录可写，工作区仍不可写', () => {
    const workspace = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'topos-ws-')));
    const state = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'topos-state-')));
    const policy: SandboxPolicy = {
      mode: 'read-only',
      workspaceRoot: workspace,
      extraWritableRoots: [state],
    };

    const allowed = kernelBackend.confine(['/usr/bin/touch', path.join(state, 'ok.txt')], policy);
    const denied = kernelBackend.confine(
      ['/usr/bin/touch', path.join(workspace, 'nope.txt')],
      policy,
    );
    const allowedRun = spawnSync(allowed.argv[0] ?? '', [...allowed.argv.slice(1)], {
      encoding: 'utf8',
    });
    const deniedRun = spawnSync(denied.argv[0] ?? '', [...denied.argv.slice(1)], {
      encoding: 'utf8',
    });

    expect(allowedRun.status).toBe(0);
    expect(fs.existsSync(path.join(state, 'ok.txt'))).toBe(true);
    expect(fs.existsSync(path.join(workspace, 'nope.txt'))).toBe(false);
    expect(
      classifyExecution({ exitCode: deniedRun.status, stderr: deniedRun.stderr }, denied).verdict,
    ).toBe('denied');

    fs.rmSync(workspace, { recursive: true, force: true });
    fs.rmSync(state, { recursive: true, force: true });
  });
});
