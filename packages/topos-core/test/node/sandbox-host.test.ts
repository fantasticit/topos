import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { isSandboxError } from '@/exec/sandbox';
import { createNodeSandboxHost } from '@/node';

const host = createNodeSandboxHost();

let base = '';

beforeAll(() => {
  base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'topos-node-host-')));
  fs.writeFileSync(path.join(base, 'runnable.sh'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  fs.writeFileSync(path.join(base, 'plain.txt'), 'not executable\n', { mode: 0o644 });
});

afterAll(() => {
  fs.rmSync(base, { recursive: true, force: true });
});

describe('node/sandbox-host 宿主事实', () => {
  it('如实报告平台，不做任何「该用哪个后端」的判定', () => {
    expect(host.platform).toBe(process.platform);
  });

  it('可执行位判定：可执行、不可执行、不存在三种结局各自正确', () => {
    expect(host.isExecutable(path.join(base, 'runnable.sh'))).toBe(true);
    expect(host.isExecutable(path.join(base, 'plain.txt'))).toBe(false);
    expect(host.isExecutable(path.join(base, 'no-such-file'))).toBe(false);
  });

  it('临时区给的是已解析的真实路径——Seatbelt 按真实路径匹配，给软链等于给了条不会命中的规则', () => {
    expect(host.tempDirs.length).toBeGreaterThan(0);
    for (const dir of host.tempDirs) {
      expect(dir).toBe(fs.realpathSync.native(dir));
      expect(path.isAbsolute(dir)).toBe(true);
    }
  });

  it('临时区去重：/tmp 与 TMPDIR 解析到同一处时只出现一次', () => {
    expect(new Set(host.tempDirs).size).toBe(host.tempDirs.length);
  });
});

describe('exec/sandbox 错误守卫', () => {
  it('非 SandboxError 一律不认，哪怕它自带一个同名的 code 字段', () => {
    expect(isSandboxError(new Error('像那么回事'))).toBe(false);
    expect(isSandboxError({ code: 'SANDBOX_UNAVAILABLE' })).toBe(false);
    expect(isSandboxError(null)).toBe(false);
  });
});
