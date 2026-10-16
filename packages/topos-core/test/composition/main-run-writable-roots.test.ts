/**
 * **主运行的配置形状一路走到每个沙箱后端**（`topos-readonly-write-boundary` §5.1）。
 *
 * 起点是组合根交给 `createToolSuite` 的那一份 `extraWritableRootsByMode`，终点是后端
 * 产出的授权表。主目录取一个**包含工作区**的路径：否则「主目录不在」与「工作区不在」
 * 两条断言能被一个只摘工作区的实现同时满足。
 *
 * 替身层（四个后端的 argv）本机都能跑；真内核层只有 seatbelt 能在本机跑，bwrap /
 * Landlock / Windows ACL 的真内核验证待对应真机（tasks 6.x）。
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { AgentConfig } from '@/composition/agent';
import {
  beginRun,
  createProcessContext,
  openSessionContext,
  openWorkspaceContext,
} from '@/composition/index';
import { createToolSuite } from '@/composition/tools';
import { BWRAP_EXEC_PATH, createBwrapBackend } from '@/exec/backends/bwrap';
import { LANDLOCK_LAUNCHER_PATH, createLandlockBackend } from '@/exec/backends/landlock';
import { createSeatbeltBackend } from '@/exec/backends/seatbelt';
import { createWindowsAclBackend } from '@/exec/backends/windows-acl';
import type { SandboxMode, SandboxPolicy } from '@/exec/sandbox';
import { createNodeSandboxHost } from '@/node';

import { stubHost } from '../exec/support';
import { dropHome, makeHome } from './support';

const WINDOWS_LAUNCHER = 'C:\\Program Files\\Topos\\node.exe';

let base = '';
let homedir = '';
let workspace = '';
let landing = '';

beforeAll(async () => {
  base = fs.realpathSync.native(await makeHome('main-run-roots'));
  homedir = path.join(base, 'home');
  workspace = path.join(homedir, 'ws');
  landing = path.join(workspace, 'out');
  fs.mkdirSync(landing, { recursive: true });
});

afterAll(async () => {
  await dropHome(base);
});

/** 组合根交出来的那一份：只读 = 落点；可写 = 落点 + 主目录。 */
async function policyOf(mode: SandboxMode): Promise<SandboxPolicy> {
  const runtime = createProcessContext({ home: path.join(base, 'data'), homedir });
  const opened = await openWorkspaceContext(runtime, {
    userId: 'u1',
    workspaceId: 'w1',
    root: workspace,
  });
  const run = beginRun(openSessionContext(opened, { sessionId: 's1' }), { runId: 'r1' });
  try {
    const suite = createToolSuite(run, {
      deploymentMode: 'read-only',
      requiredEnforcement: 'full',
      approvedMode: mode,
      extraWritableRootsByMode: {
        readOnly: [landing],
        workspaceWrite: [landing, homedir],
        workspaceRootIdentity: workspace,
      },
    } as unknown as AgentConfig);
    return suite.context.policy as SandboxPolicy;
  } finally {
    run.dispose();
  }
}

function linuxHost(execPath: string) {
  return stubHost({
    platform: 'linux',
    tempDirs: ['/tmp'],
    isExecutable: (file: string) => file === execPath,
  });
}

/** 每个后端把哪些路径授权成可写，按各自的 argv 方言取出来。 */
const BACKENDS: Record<string, (policy: SandboxPolicy) => readonly string[]> = {
  seatbelt: (policy) => {
    const profile = createSeatbeltBackend({ host: stubHost() }).confine(['/bin/echo'], policy)
      .argv[5];
    return [...(profile ?? '').matchAll(/\(allow file-write\* \(subpath "([^"]+)"\)\)/gu)].map(
      (match) => match[1] ?? '',
    );
  },
  bwrap: (policy) => {
    const argv = createBwrapBackend({ host: linuxHost(BWRAP_EXEC_PATH) }).confine(
      ['/bin/echo'],
      policy,
    ).argv;
    return argv.flatMap((value, index) => (value === '--bind' ? [argv[index + 1] ?? ''] : []));
  },
  landlock: (policy) => {
    const argv = createLandlockBackend({ host: linuxHost(LANDLOCK_LAUNCHER_PATH) }).confine(
      ['/bin/echo'],
      policy,
    ).argv;
    return argv.flatMap((value, index) => (value === '--rw' ? [argv[index + 1] ?? ''] : []));
  },
  windowsAcl: (policy) => {
    const argv = createWindowsAclBackend({
      host: stubHost({
        platform: 'win32',
        tempDirs: ['C:\\Temp'],
        isExecutable: (file: string) => file === WINDOWS_LAUNCHER,
      }),
      launcherArgv: [WINDOWS_LAUNCHER, 'runner.js'],
    }).confine(['git.exe'], policy).argv;
    return argv.flatMap((value, index) => (value === '--writable' ? [argv[index + 1] ?? ''] : []));
  },
};

describe('主运行只读档：每个后端只授权落点', () => {
  it.each(Object.keys(BACKENDS))('%s：有落点，没有工作区，没有主目录', async (name) => {
    const granted = BACKENDS[name]?.(await policyOf('read-only')) ?? [];

    expect([
      granted.includes(landing),
      granted.includes(workspace),
      granted.includes(homedir),
    ]).toEqual([true, false, false]);
  });

  /*
   * Landlock 的规则只放宽不收回，内含禁区（`homeEscapePaths`）的主目录在那个后端上从来
   * 不授权（`landlock.ts` 的 `deniedWritableRootsFor` 过滤）——那是既有行为，不是本条要守的。
   */
  it.each(Object.keys(BACKENDS))('%s（负控制）：可写档授权工作区与主目录', async (name) => {
    const granted = BACKENDS[name]?.(await policyOf('workspace-write')) ?? [];

    expect([granted.includes(workspace), granted.includes(homedir)]).toEqual([
      true,
      name !== 'landlock',
    ]);
  });
});

const seatbelt = createSeatbeltBackend({ host: createNodeSandboxHost() });

describe.skipIf(!seatbelt.supports())('主运行只读档 · seatbelt 真内核', () => {
  function write(policy: SandboxPolicy, target: string): number | null {
    const [command, ...args] = seatbelt.confine(
      ['/bin/sh', '-c', `printf x > '${target}'`],
      policy,
    ).argv;
    return spawnSync(command ?? '', args, { encoding: 'utf8' }).status;
  }

  it('写工作区、写主目录被拒且盘上无文件；写落点成功', async () => {
    const policy = await policyOf('read-only');
    const targets = [
      path.join(workspace, 'ws-probe.txt'),
      path.join(homedir, 'home-probe.txt'),
      path.join(landing, 'landing-probe.txt'),
    ];

    const codes = targets.map((target) => write(policy, target) === 0);

    expect(codes).toEqual([false, false, true]);
    expect(targets.map((target) => fs.existsSync(target))).toEqual([false, false, true]);
  });
});
