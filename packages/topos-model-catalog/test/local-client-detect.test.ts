import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { detectLocalClient } from '@/local-client-detect.js';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function sandbox() {
  const root = await mkdtemp(join(tmpdir(), 'topos-detect-'));
  roots.push(root);
  const bin = join(root, 'bin');
  await mkdir(bin);
  // PATH 只指向沙箱：本机真装了客户端也不影响判定。
  return { root, bin, env: { HOME: root, PATH: bin } };
}

async function install(bin: string, name: string) {
  await writeFile(join(bin, name), '#!/bin/sh\n');
  await chmod(join(bin, name), 0o755);
}

describe('本机客户端安装与登录探测', () => {
  it('Codex：可执行文件决定已安装，主目录下的认证文件决定已登录', async () => {
    const { root, bin, env } = await sandbox();
    // 「未安装」不在这里断言：查找还会看几处系统固定目录，开发机上真装了就会是已安装。
    await install(bin, 'codex');
    expect(await detectLocalClient('codex', env)).toEqual({ installed: true, signedIn: false });
    await mkdir(join(root, '.codex'));
    await writeFile(join(root, '.codex/auth.json'), '{}');
    expect(await detectLocalClient('codex', env)).toEqual({ installed: true, signedIn: true });
  });

  it('Claude Code：静态密钥算已登录；macOS 上没有文件线索时如实给不知道', async () => {
    const { root, bin, env } = await sandbox();
    await install(bin, 'claude');
    expect(await detectLocalClient('claude-code', env, 'linux')).toEqual({
      installed: true,
      signedIn: false,
    });
    expect(await detectLocalClient('claude-code', env, 'darwin')).toEqual({ installed: true });
    await mkdir(join(root, '.claude'));
    await writeFile(
      join(root, '.claude/settings.json'),
      JSON.stringify({ env: { ANTHROPIC_AUTH_TOKEN: 'static' } }),
    );
    expect(await detectLocalClient('claude-code', env, 'darwin')).toEqual({
      installed: true,
      signedIn: true,
    });
  });
});
