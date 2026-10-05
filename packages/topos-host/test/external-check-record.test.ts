/**
 * **检查结果得留在磁盘上，重开还认得。**
 *
 * 现场：用户在「插件 → 外部 Agent」点了检查、结论是通过；第二次打开这一页，两张卡
 * 又都写着「未检查」。结论从前只活在配置页那个组件的 `useState` 里——组件一卸载就没了，
 * 而配置本身（`config.json` 的 `topos.external-agent`）里从来没有过这一格。
 *
 * 这条用例守的是**从 RPC 到 DocStore 再回到 RPC 的整条来回**：检查一次，再列一次，
 * 上一次的结论连同它的观测时刻都还在。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import {
  readExternalConfig,
  type AgentAvailability,
  type ProcessSupervisor,
} from '@topos/plugin-external-agent';
import { ToposHost } from '@test/test-host.js';
import { handleExternalAgent } from '@/external-agent-rpc.js';
import { closeExternalRuntime } from '@/external-agent-runtime.js';

/** 无论选中哪一种提供方，版本探测都得到同一个确定的“未安装”结果。 */
function missingSupervisor(): ProcessSupervisor {
  return {
    async launch(): Promise<never> {
      throw Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' });
    },
    async dispose() {},
  };
}

interface ListedConfig {
  readonly profiles: readonly { readonly id: string }[];
  readonly checks: readonly AgentAvailability[];
}

it('检查过的结论连同观测时刻落进配置，重新列出时仍在', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-external-check-'));
  const host = new ToposHost({ home, homedir: home, processSupervisor: missingSupervisor() });
  try {
    const before = (await readExternalConfig(host.process.docs)) as ListedConfig;
    expect(before.checks).toEqual([]);

    /*
     * **档案 id 从清单里取，不写死。**
     *
     * 这里原本写死 `'gemini'`，而缺省档案表后来把它换成了 `antigravity`
     * （接入 Antigravity CLI 那一笔），于是这条用例在 main 上一直红着——它守的是
     * 「检查结论落不落盘」，与具体哪一家无关，写死一个名字只是给自己埋了一颗雷。
     */
    const target = before.profiles[0]?.id;
    expect(target, '缺省档案表是空的，这条用例等于没跑').toBeTypeOf('string');

    const at = Date.now();
    const checked = (await handleExternalAgent(host, 'external-agent.check', {
      id: target,
    })) as AgentAvailability;
    expect(checked).toMatchObject({ profileId: target, state: 'not-installed' });

    const after = (await readExternalConfig(host.process.docs)) as ListedConfig;
    expect(after.checks).toEqual([checked]);
    expect(after.checks[0]?.checkedAt).toBeGreaterThanOrEqual(at);
  } finally {
    await closeExternalRuntime(host);
    host.dispose();
    await rm(home, { recursive: true, force: true });
  }
});
