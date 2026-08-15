import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import * as runtimeEntry from '@/index';
import { SANDBOX_SEAM, createProcessContext } from '@/composition';
import { isSandboxError, type ConfinedArgv, type SandboxPolicy } from '@/exec/sandbox';

import { makeHome, dropHome } from '../composition/support';
import { stubHost } from './support';

const policy: SandboxPolicy = { mode: 'read-only', workspaceRoot: '/ws' };

const homes: string[] = [];

async function home(): Promise<string> {
  const dir = await makeHome('exec-wiring');
  homes.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(homes.splice(0).map(dropHome));
});

describe('组合根装配沙箱接缝', () => {
  it('进程上下文持有沙箱接缝，并把它注册进服务面', async () => {
    const ctx = createProcessContext({ home: await home(), sandboxHost: stubHost() });

    expect(ctx.registry.services.resolve(SANDBOX_SEAM)).toBe(ctx.sandbox);

    const confined = ctx.sandbox.confine(['/bin/echo', 'hi'], policy);
    expect(confined.backend).toBe('seatbelt');
    expect(confined.argv).not.toEqual(['/bin/echo', 'hi']);

    ctx.dispose();
  });

  it('本主机没有任何可用后端时，装配照常成功，但 confine 拒绝——fail-closed 在调用点', async () => {
    const ctx = createProcessContext({
      home: await home(),
      sandboxHost: stubHost({ platform: 'linux' }),
    });

    let returned: unknown = 'never-assigned';
    try {
      returned = ctx.sandbox.confine(['/bin/echo'], policy);
    } catch (error) {
      expect(isSandboxError(error, 'SANDBOX_UNAVAILABLE')).toBe(true);
    }

    expect(returned).toBe('never-assigned');
    ctx.dispose();
  });

  it('宿主可以整体换掉沙箱实现——远程执行接进来时不必改组合根', async () => {
    const wrapped: ConfinedArgv = {
      backend: 'remote',
      argv: ['/usr/bin/remote-exec', '/bin/echo'],
      enforcement: 'partial',
      denialSignatures: ['remote: denied'],
      runnerFailureRules: [],
    };
    const ctx = createProcessContext({ home: await home(), sandbox: { confine: () => wrapped } });

    expect(ctx.sandbox.confine(['/bin/echo'], policy)).toBe(wrapped);
    ctx.dispose();
  });

  it('无法识别的沙箱配置在装配时就报错，不留到第一次执行命令', async () => {
    const target = await home();

    expect(() =>
      createProcessContext({ home: target, sandbox: 'danger-no-sandbox' as 'auto' }),
    ).toThrow(/UNKNOWN_SANDBOX_PROVIDER|沙箱/);
  });
});

describe('沙箱的公开面', () => {
  it('转出类型与纯函数，供消费者读取执行完整性与归因', () => {
    const required = [
      'SANDBOX_MODES',
      'CONFINED_SANDBOX_MODES',
      'SANDBOX_ENFORCEMENTS',
      'SandboxError',
      'SandboxUnavailableError',
      'assertConfinedPolicy',
      'classifyExecution',
      'resolveSandboxPolicy',
      'isUnrestricted',
      'SANDBOX_SEAM',
    ];

    expect(required.filter((name) => !(name in runtimeEntry))).toEqual([]);
  });

  it('具体后端的工厂不出包：包外没有第二个装配点', () => {
    const exported = Object.keys(runtimeEntry);

    expect(exported).not.toContain('createSeatbeltBackend');
    expect(exported).not.toContain('createSandbox');
    expect(exported).not.toContain('createNodeSandboxHost');
    expect(exported).not.toContain('selectSandbox');
  });
});

const srcRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..', 'src');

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

describe('后端的具体化同样只发生在组合根', () => {
  it('src/ 下只有 composition/ 调用后端工厂，exec 的其余部分只认接口', async () => {
    const files = await listSourceFiles(srcRoot);
    const offenders: string[] = [];

    for (const file of files) {
      const relative = path.relative(srcRoot, file);
      if (relative.startsWith('composition') || relative.endsWith('backends/seatbelt.ts')) {
        continue;
      }
      const source = (await readFile(file, 'utf8')).replace(/\/\*[\s\S]*?\*\//g, ' ');
      if (/(?<!function )\bcreateSeatbeltBackend\s*\(/.test(source)) {
        offenders.push(relative);
      }
    }

    expect(offenders).toEqual([]);
    expect(files.length).toBeGreaterThan(0);
  });
});
