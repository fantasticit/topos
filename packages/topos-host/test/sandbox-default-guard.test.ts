/**
 * **客户端没说沙箱档时，宿主兜的是 `workspace-write`——不是最宽的那一档。**
 *
 * 这条规矩写在 `control.ts` 的 `sandboxOf` 上：「不受限执行必须是调用方打出来的字，
 * 不是我们送的」。但它**此前一条用例都没有**——把那句 `?? 'workspace-write'` 改成
 * `?? 'danger-full-access'`，host 全量 577 条一条不红。
 *
 * 补这条的直接原因：桌面端的缺省已经改成完全访问（`app-state.ts`）。放宽那一处是
 * 一次显式的产品决定，而这一处**不是同一件事**：
 *
 *  - 界面那个缺省是**用户的选择**，它会作为参数显式发出来；
 *  - 这里兜的是**根本没发这个参数**的调用方——脚本、旧版页面、别的集成。
 *
 * 两者混为一谈的后果是：任何一个不吭声的客户端自动拿到全盘写权限，而没有任何一处
 * 会说这件事发生过。缺省放宽之后，这道兜底就是最后一个还在坚持这条界线的地方。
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
  it('不给 sandboxMode 时兜 workspace-write，不是完全访问', async () => {
    expect(await sandboxSeenBy({})).toBe('workspace-write');
  });

  /** 给了就用给的那一档——兜底不许盖掉调用方打出来的字。 */
  it('显式给了完全访问就照办', async () => {
    expect(await sandboxSeenBy({ sandboxMode: 'danger-full-access' })).toBe('danger-full-access');
  });

  it('显式给了只读也照办', async () => {
    expect(await sandboxSeenBy({ sandboxMode: 'read-only' })).toBe('read-only');
  });
});
