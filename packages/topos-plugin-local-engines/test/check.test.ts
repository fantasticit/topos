/**
 * 平台拒绝启动时的结论：授权记下的程序文件不见了（版本目录被清理）不再落进「检查失败」，
 * 而是按统一口径重新找一遍——找不到是未安装，找到了（位置变了）是需要重新授权。
 */
import { chmod, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { checkExternalProfile } from '@/check.js';
import type { AgentProfile, ProcessSupervisor } from '@/ports.js';

const profile: AgentProfile = {
  id: 'engine:claude-cli',
  name: 'Claude Code',
  provider: 'claude',
  enabled: true,
  command: 'claude',
};

function denying(code: string): ProcessSupervisor {
  return {
    async launch() {
      throw Object.assign(new Error('平台拒绝启动'), { code });
    },
    async dispose() {},
  };
}

async function homeWith(program?: string): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'topos-local-engines-check-'));
  if (program !== undefined) {
    const file = path.join(root, '.local', 'bin', program);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, '#!/bin/sh\nexit 0\n');
    await chmod(file, 0o755);
  }
  return root;
}

/**
 * 执行环境只有检查进程继承的几个键；重新查找用宿主的完整环境（授权预览的口径）。系统级固定
 * 目录换成空，结论不取决于开发机装了什么。
 */
async function check(code: string, root: string, hostEnvironment: Record<string, string> = {}) {
  return checkExternalProfile(profile, denying(code), { HOME: root, PATH: '/nonexistent' }, root, {
    environment: { HOME: root, PATH: '/nonexistent', ...hostEnvironment },
    systemDirectories: [],
  });
}

/** `--version` 立刻以 `code` 退出、往标准错误写 `stderr` 的程序。 */
function failingVersion(stderr: string, code: number): ProcessSupervisor {
  return {
    async launch(options) {
      if (stderr !== '') {
        options.stderr(new TextEncoder().encode(stderr));
      }
      return {
        exited: Promise.resolve({ code }),
        async write() {},
        end() {},
        async stop() {},
      };
    },
    async dispose() {},
  };
}

describe('失败原因的出处', () => {
  it('程序自己说了话：原文作原因，标为程序原文', async () => {
    const root = await homeWith('claude');
    const result = await checkExternalProfile(
      profile,
      failingVersion('fatal: config parse error', 2),
      { HOME: root },
      root,
    );

    expect(result).toMatchObject({ state: 'check-failed', detailSource: 'program' });
    expect(result.detail).toContain('config parse error');
  });

  it('程序一声不吭：原因是本插件自己的话，不标程序原文', async () => {
    const root = await homeWith('claude');
    const result = await checkExternalProfile(profile, failingVersion('', 2), { HOME: root }, root);

    expect(result.state).toBe('check-failed');
    expect(result.detailSource).toBeUndefined();
    expect(result.detail).toBeTruthy();
  });
});

describe('平台拒绝码到结论', () => {
  it('授权路径已失效、按统一口径还找得到程序：需要重新授权（程序已变化）', async () => {
    const result = await check('executable-resolution-failed', await homeWith('claude'));

    expect(result).toMatchObject({ state: 'permission-required', cause: 'program-changed' });
  });

  it('重新查找与授权预览同一组输入：只有宿主环境里才有的安装目录也算找得到', async () => {
    const root = await homeWith();
    const pnpmHome = path.join(root, 'pnpm-home');
    await mkdir(pnpmHome, { recursive: true });
    await writeFile(path.join(pnpmHome, 'claude'), '#!/bin/sh\nexit 0\n');
    await chmod(path.join(pnpmHome, 'claude'), 0o755);

    const result = await check('executable-resolution-failed', root, { PNPM_HOME: pnpmHome });

    expect(result).toMatchObject({ state: 'permission-required', cause: 'program-changed' });
  });

  it('授权路径已失效、也找不到程序：未安装', async () => {
    const result = await check('executable-resolution-failed', await homeWith());

    expect(result).toMatchObject({ state: 'not-installed', cause: 'program-missing' });
  });

  it.each(['grant-missing-or-revoked', 'grant-missing-or-stale'])(
    '没有可用授权（%s）：缺授权',
    async (code) => {
      const result = await check(code, await homeWith('claude'));

      expect(result).toMatchObject({ state: 'permission-required', cause: 'grant-missing' });
    },
  );

  it('没有授权、也找不到程序：未安装（「已找到」只在真找到时说）', async () => {
    const result = await check('grant-missing-or-revoked', await homeWith());

    expect(result).toMatchObject({ state: 'not-installed', cause: 'program-missing' });
  });

  it('其他平台拒绝仍是检查失败，原始拒绝码另存', async () => {
    const result = await check('deployment-denied', await homeWith('claude'));

    expect(result).toMatchObject({
      state: 'check-failed',
      cause: 'platform-denied',
      reason: 'deployment-denied',
    });
  });
});
