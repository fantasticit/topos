/**
 * **客户端没说沙箱档时，宿主保持产品缺省的 `danger-full-access`。**
 *
 * 审批策略已经从沙箱中独立出来：标准模式会在完全访问下对 Shell 精确命令首次询问，
 * 因而旧客户端未携带该字段时也必须与桌面和 CLI 使用同一缺省，不能静默落到另一档。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';
import { ToposHost } from '@/host.js';

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function tempDir(prefix: string): Promise<string> {
  const made = await mkdtemp(path.join(os.tmpdir(), prefix));
  dirs.push(made);
  return made;
}

/**
 * 拦下 `submit`，把它收到的那一档记下来。
 *
 * 判据落在**交给 `host.submit` 的那个值**上：那是这一格唯一的产出，而真跑一轮
 * 要连上模型。
 */
async function sandboxSeenBy(params: Record<string, unknown>): Promise<string | undefined> {
  const home = await tempDir('topos-sdg-home-');
  const homedir = await tempDir('topos-sdg-homedir-');
  const host = new ToposHost({ home, homedir, env: {} });
  let seen: string | undefined;
  const original = host.submit.bind(host);
  Object.defineProperty(host, 'submit', {
    value: async (_sessionId: string, _text: string, mode: string) => {
      seen = mode;
      return { accepted: true };
    },
    configurable: true,
  });
  try {
    await dispatchControl(host, {
      jsonrpc: '2.0',
      id: 1,
      method: 'session.submit',
      params: { sessionId: 's1', text: '干点活', ...params },
    });
  } catch {
    // 这一格判的是"传下去的是哪一档"，下游怎么收场不在本文件的判据里。
  } finally {
    void original;
    host.dispose();
  }
  return seen;
}

describe('没给沙箱档时的兜底', () => {
  it('不给 sandboxMode 时保持完全访问缺省', async () => {
    expect(await sandboxSeenBy({})).toBe('danger-full-access');
  });

  /** 给了就用给的那一档——兜底不许盖掉调用方打出来的字。 */
  it('显式给了完全访问就照办', async () => {
    expect(await sandboxSeenBy({ sandboxMode: 'danger-full-access' })).toBe('danger-full-access');
  });

  it('显式给了只读也照办', async () => {
    expect(await sandboxSeenBy({ sandboxMode: 'read-only' })).toBe('read-only');
  });
});
