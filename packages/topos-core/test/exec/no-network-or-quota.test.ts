import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { BWRAP_EXEC_PATH, createBwrapBackend } from '@/exec/backends/bwrap';
import { LANDLOCK_LAUNCHER_PATH, createLandlockBackend } from '@/exec/backends/landlock';
import { createSeatbeltBackend } from '@/exec/backends/seatbelt';
import { createWindowsAclBackend } from '@/exec/backends/windows-acl';
import {
  SANDBOX_MODES,
  type SandboxBackend,
  type SandboxHost,
  type SandboxPolicy,
} from '@/exec/sandbox';

import { stubHost } from './support';

/**
 * tasks 8.4：**本 change 未引入网络管控与资源配额**，二者各是独立接缝（design D2 / D9）。
 *
 * 这条必须是断言而不是口头确认。顺手加一个 `--unshare-net` 是最容易发生的越界：
 * 它看起来只是「更安全一点」，实际是实现了一个从未被声明的语义——调用方读文档
 * 以为只限制了文件效果，实际连 DNS 都没了，而故障现场毫无线索。
 */
const NETWORK_TOKENS = [
  'unshare-net',
  'share-net',
  'unshare-all',
  'net-none',
  'network',
  'nonetwork',
  'deny-network',
  'firewall',
  'proxy',
];

const QUOTA_TOKENS = [
  'rlimit',
  'setrlimit',
  'ulimit',
  'cgroup',
  'cpu-shares',
  'cpus=',
  'memory=',
  'memory-limit',
  'pids-limit',
  'nofile',
  'nproc',
  'timeout=',
];

const FORBIDDEN = [...NETWORK_TOKENS, ...QUOTA_TOKENS];

const WINDOWS_LAUNCHER = 'C:\\Program Files\\Topos\\node.exe';

function hostFor(platform: string, execPath: string, tempDirs: readonly string[]): SandboxHost {
  return stubHost({ platform, tempDirs, isExecutable: (file: string) => file === execPath });
}

const BACKENDS: ReadonlyArray<readonly [string, SandboxBackend]> = [
  ['seatbelt', createSeatbeltBackend({ host: stubHost() })],
  ['bwrap', createBwrapBackend({ host: hostFor('linux', BWRAP_EXEC_PATH, ['/tmp']) })],
  ['landlock', createLandlockBackend({ host: hostFor('linux', LANDLOCK_LAUNCHER_PATH, ['/tmp']) })],
  [
    'windows-acl',
    createWindowsAclBackend({
      host: hostFor('win32', WINDOWS_LAUNCHER, ['C:\\Temp']),
      launcherArgv: [WINDOWS_LAUNCHER, 'runner.js'],
    }),
  ],
];

const POLICIES: ReadonlyArray<readonly [string, SandboxPolicy]> = [
  ['read-only', { mode: 'read-only', workspaceRoot: '/ws' }],
  ['workspace-write', { mode: 'workspace-write', workspaceRoot: '/ws' }],
  [
    'workspace-write + 额外可写根',
    { mode: 'workspace-write', workspaceRoot: '/ws', extraWritableRoots: ['/var/state'] },
  ],
];

describe('exec · 本接缝不做网络管控，也不做资源配额', () => {
  it.each(BACKENDS)('%s 后端产出的命令行不含任何网络或配额参数', (id, backend) => {
    for (const [, policy] of POLICIES) {
      // Windows 后端表达不了额外可写根，会当场拒绝（D-W6）；那条策略在它身上
      // 根本产不出命令行，不是本用例要验的东西。
      if (id === 'windows-acl' && policy.extraWritableRoots !== undefined) {
        continue;
      }
      const joined = backend.confine(['/bin/echo', 'hi'], policy).argv.join('\u0000').toLowerCase();

      expect(FORBIDDEN.filter((token) => joined.includes(token))).toEqual([]);
    }
  });

  it('Seatbelt 策略正文同样只收窄文件写效果', () => {
    const backend = createSeatbeltBackend({ host: stubHost() });

    for (const [, policy] of POLICIES) {
      const profile = (backend.confine(['/bin/echo'], policy).argv[5] ?? '').toLowerCase();

      expect(FORBIDDEN.filter((token) => profile.includes(token))).toEqual([]);
      expect(profile).toContain('file-write');
    }
  });

  it('模式词汇表里没有任何描述网络或配额的取值', () => {
    expect([...SANDBOX_MODES]).toEqual(['read-only', 'workspace-write', 'danger-full-access']);
    expect(SANDBOX_MODES.filter((mode) => FORBIDDEN.some((token) => mode.includes(token)))).toEqual(
      [],
    );
  });
});

const srcExec = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..', 'src/exec');

async function listSourceFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = await Promise.all(
    entries.map(async (entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        return listSourceFiles(full);
      }
      return entry.name.endsWith('.ts') ? [full] : [];
    }),
  );
  return files.flat();
}

/**
 * 去掉注释再扫。
 *
 * 注释里写明「刻意不加 `--unshare-net`」是**好事**——把它当违规会逼人删掉最该
 * 留下的那几行说明（与 `test/composition/seam-construction.test.ts` 同一取舍）。
 */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

describe('exec · 源码层面也没有偷偷长出网络或配额的分支', () => {
  it('src/exec/ 的可执行代码里不出现任何网络或配额的原语', async () => {
    const files = await listSourceFiles(srcExec);
    const offenders: string[] = [];

    for (const file of files) {
      const source = stripComments(await readFile(file, 'utf8')).toLowerCase();
      const hits = FORBIDDEN.filter((token) => source.includes(token));
      if (hits.length > 0) {
        offenders.push(`${path.relative(srcExec, file)}: ${hits.join(',')}`);
      }
    }

    expect(offenders).toEqual([]);
    expect(files.length).toBeGreaterThan(0);
  });
});
