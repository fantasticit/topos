import { createHash } from 'node:crypto';
import { chmod, mkdtemp, mkdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import type { ProcessExecutableRequestV1 } from '@topos/plugin-contract';

import { createNodeProcessExecutableResolver } from '@/node/process-executable-resolver.js';
import type { ProcessExecutableGrantV1 } from '@/node/process-policy-broker.js';

const sha256 = (bytes: string) =>
  `sha256:${createHash('sha256').update(bytes).digest('hex')}` as const;
const permissions = {
  args: { fixedPrefixes: [[]], allowTrailing: true, maxCount: 4, maxBytes: 128 },
  env: { inheritKeys: [], literalKeys: [], secretSlots: [] },
  cwd: { kinds: ['user-home'] },
  network: false,
  gui: false,
  signals: ['terminate'],
  readyDeadlineMs: 1_000,
  health: 'process',
  restart: { maxAttempts: 0, windowMs: 60_000 },
} as const;

function grant(executable: ProcessExecutableGrantV1['executable']): ProcessExecutableGrantV1 {
  return {
    version: 1,
    plugin: { id: 'fixture.process', packageDigest: sha256('package') },
    capability: 'process',
    requestId: 'worker',
    executableId: 'server',
    executable,
    permissions,
    revision: 1,
    auditedAt: '2026-10-06T00:00:00.000Z',
  };
}

describe('Node process executable resolver', () => {
  it('packaged executable 每次按真实字节复算摘要并拒绝路径中的 symlink', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'topos-process-package-'));
    await mkdir(path.join(root, 'bin'));
    await writeFile(path.join(root, 'bin', 'server'), 'first');
    await chmod(path.join(root, 'bin', 'server'), 0o755);
    const request = {
      id: 'server',
      source: 'packaged',
      path: 'bin/server',
      sha256: sha256('first'),
      permissions,
    } satisfies ProcessExecutableRequestV1;
    const resolver = createNodeProcessExecutableResolver();
    expect(
      await resolver.resolve({
        packageRoot: root,
        request,
        grant: grant({ source: 'packaged', path: 'bin/server', sha256: sha256('first') }),
        pathValue: undefined,
      }),
    ).toMatchObject({ sha256: sha256('first') });

    await writeFile(path.join(root, 'bin', 'server'), 'second');
    expect(
      await resolver.resolve({
        packageRoot: root,
        request,
        grant: grant({ source: 'packaged', path: 'bin/server', sha256: sha256('first') }),
        pathValue: undefined,
      }),
    ).toMatchObject({ sha256: sha256('second') });

    await symlink(path.join(root, 'bin', 'server'), path.join(root, 'linked-server'));
    await expect(
      resolver.resolve({
        packageRoot: root,
        request: { ...request, path: 'linked-server' },
        grant: grant({ source: 'packaged', path: 'linked-server', sha256: sha256('second') }),
        pathValue: undefined,
      }),
    ).rejects.toThrow('符号链接');
  });

  it('system PATH 漂移返回新 canonical path/digest，且拒绝无执行权限文件', async () => {
    const first = await mkdtemp(path.join(os.tmpdir(), 'topos-process-path-a-'));
    const second = await mkdtemp(path.join(os.tmpdir(), 'topos-process-path-b-'));
    await writeFile(path.join(first, 'fixture-server'), 'first');
    await writeFile(path.join(second, 'fixture-server'), 'second');
    await chmod(path.join(first, 'fixture-server'), 0o755);
    await chmod(path.join(second, 'fixture-server'), 0o755);
    const request = {
      id: 'server',
      source: 'system',
      commandNames: ['fixture-server'],
      permissions,
    } satisfies ProcessExecutableRequestV1;
    const resolver = createNodeProcessExecutableResolver();
    const firstPath = await realpath(path.join(first, 'fixture-server'));
    const secondPath = await realpath(path.join(second, 'fixture-server'));
    const expectedGrant = grant({
      source: 'system',
      path: firstPath,
      sha256: sha256('first'),
    });
    expect(
      await resolver.resolve({
        packageRoot: first,
        request,
        grant: expectedGrant,
        pathValue: first,
      }),
    ).toMatchObject({ path: firstPath, sha256: sha256('first') });
    expect(
      await resolver.resolve({
        packageRoot: first,
        request,
        grant: expectedGrant,
        pathValue: second,
      }),
    ).toMatchObject({ path: secondPath, sha256: sha256('second') });

    await chmod(path.join(second, 'fixture-server'), 0o644);
    await expect(
      resolver.resolve({ packageRoot: first, request, grant: expectedGrant, pathValue: second }),
    ).rejects.toThrow('执行权限');
  });

  describe('授权绑定方式', () => {
    /** 入口是符号链接：先指向 v1，再改指向 v2 并删掉 v1（自动更新的典型形状）。 */
    async function updatedEntry() {
      const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'topos-process-entry-')));
      const v1 = path.join(root, 'versions', '1', 'worker');
      const v2 = path.join(root, 'versions', '2', 'worker');
      for (const [file, body] of [
        [v1, 'v1'],
        [v2, 'v2'],
      ] as const) {
        await mkdir(path.dirname(file), { recursive: true });
        await writeFile(file, body);
        await chmod(file, 0o755);
      }
      const entry = path.join(root, 'bin', 'worker');
      await mkdir(path.dirname(entry), { recursive: true });
      await symlink(v1, entry);
      const granted = grant({ source: 'system', path: entry, sha256: sha256('v1') });
      await rm(entry);
      await symlink(v2, entry);
      await rm(path.dirname(v1), { recursive: true });
      return { entry, v2, granted };
    }

    const request = (binding?: 'entry') =>
      ({
        id: 'server',
        source: 'system',
        commandNames: ['worker'],
        userSelected: true,
        ...(binding === undefined ? {} : { binding }),
        permissions,
      }) satisfies ProcessExecutableRequestV1;

    it('入口绑定：入口换指向、旧版本被删后仍按入口路径解析', async () => {
      const { entry, granted } = await updatedEntry();

      const observed = await createNodeProcessExecutableResolver().resolve({
        packageRoot: '/unused',
        request: request('entry'),
        grant: granted,
        pathValue: undefined,
      });

      expect(observed.path).toBe(entry);
    });

    it('内容绑定：同样的更新解析到新文件与新摘要，交由授权判定为程序不符', async () => {
      const { v2, granted } = await updatedEntry();

      const observed = await createNodeProcessExecutableResolver().resolve({
        packageRoot: '/unused',
        request: request(),
        grant: granted,
        pathValue: undefined,
      });

      expect(observed).toEqual({ source: 'system', path: v2, sha256: sha256('v2') });
    });

    it('入口绑定：PATH 查找命中的也是入口本身，不解开符号链接', async () => {
      const { entry, granted } = await updatedEntry();

      const observed = await createNodeProcessExecutableResolver().resolve({
        packageRoot: '/unused',
        request: { ...request('entry'), userSelected: undefined },
        grant: granted,
        pathValue: path.dirname(entry),
      });

      expect(observed.path).toBe(entry);
    });
  });
});
