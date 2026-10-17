/**
 * `users/` 这棵树的拒绝理由：用途由组合根汇总后传入，core 自己不认识任何功能的名字。
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { runtimeCriticalReason } from '@/scope/runtime-access';

const HOME = path.join(path.sep, 'srv', 'topos-home');
const USERS_FILE = path.join(HOME, 'users', 'u1', 'workspaces', 'w1', 'sessions', 's.jsonl');

function reasonWith(storagePurposes?: readonly string[]): string {
  const reason = runtimeCriticalReason(HOME, USERS_FILE, { storagePurposes });
  if (reason === undefined) {
    throw new Error('users 下的路径应当被保护');
  }
  return reason;
}

describe('users 目录的理由随声明变化', () => {
  it('没有任何声明：只说会话日志与插件数据', () => {
    const reason = reasonWith();
    expect(reason).toContain('插件数据');
    expect(reasonWith([])).toBe(reason);
  });

  it('有声明：点名每一项，且仍保留「插件数据」', () => {
    const reason = reasonWith(['甲资料', '乙配置']);
    expect(reason).toContain('甲资料');
    expect(reason).toContain('乙配置');
    expect(reason).toContain('插件数据');
  });

  it('超过 6 项：只点名前 6 项并以「等」收尾', () => {
    const names = ['一号', '二号', '三号', '四号', '五号', '六号', '七号'];
    const reason = reasonWith(names);
    expect(reason).toContain('六号');
    expect(reason).not.toContain('七号');
    expect(reason).toContain('等与插件数据');
  });

  it('恰好 6 项：不加「等」', () => {
    expect(reasonWith(['一号', '二号', '三号', '四号', '五号', '六号'])).not.toContain('等');
  });

  it('其他保护条目的回执与声明无关', () => {
    const bin = path.join(HOME, 'bin', 'node');
    const daemon = path.join(HOME, 'daemon.json');
    for (const target of [bin, daemon]) {
      expect(runtimeCriticalReason(HOME, target, { storagePurposes: ['甲资料'] })).toBe(
        runtimeCriticalReason(HOME, target),
      );
    }
  });

  it('不传 options 的老调用方式仍然可用', () => {
    expect(runtimeCriticalReason(HOME, USERS_FILE)).toBe(reasonWith());
  });

  it('领域无关：理由表所在源文件里没有任何具体功能的名字', async () => {
    const source = await readFile(
      fileURLToPath(new URL('../../src/scope/runtime-access.ts', import.meta.url)),
      'utf8',
    );
    expect(source).not.toMatch(/资料库|工作项|自动化/u);
  });
});
