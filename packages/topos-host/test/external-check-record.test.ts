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
import type { DuplexProcess, ProcessLaunch, ProcessSupervisor } from '@topos/plugin-external-agent';
import { ToposHost } from '@/host.js';
import { handleExternalAgent } from '@/external-agent-rpc.js';
import { closeExternalRuntime } from '@/external-agent-runtime.js';

/** Gemini 的检查最短：一次 `--version`、一次 `--help`，两次都看标准输出。 */
const GEMINI_HELP = '--output-format --resume --approval-mode --skip-trust';

function scriptedSupervisor(): ProcessSupervisor {
  return {
    async launch(options: ProcessLaunch): Promise<DuplexProcess> {
      const answer = options.args.includes('--version') ? '0.9.1' : GEMINI_HELP;
      options.stdout(new TextEncoder().encode(answer));
      return {
        exited: Promise.resolve({ code: 0 }),
        async write() {},
        end() {},
        async stop() {},
      };
    },
    async dispose() {},
  };
}

interface ListedConfig {
  readonly profiles: readonly { readonly id: string }[];
  readonly checks: readonly { readonly profileId: string; readonly checkedAt: number }[];
}

it('检查过的结论连同观测时刻落进配置，重新列出时仍在', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-external-check-'));
  const host = new ToposHost({ home, homedir: home, externalSupervisor: scriptedSupervisor() });
  try {
    const before = (await handleExternalAgent(host, 'external-agent.list', {})) as ListedConfig;
    expect(before.checks).toEqual([]);

    const at = Date.now();
    const checked = await handleExternalAgent(host, 'external-agent.check', { id: 'gemini' });
    expect(checked).toMatchObject({ profileId: 'gemini', state: 'auth-unknown' });

    const after = (await handleExternalAgent(host, 'external-agent.list', {})) as ListedConfig;
    expect(after.checks.map((one) => one.profileId)).toEqual(['gemini']);
    expect(after.checks[0]?.checkedAt).toBeGreaterThanOrEqual(at);
  } finally {
    await closeExternalRuntime(host);
    host.dispose();
    await rm(home, { recursive: true, force: true });
  }
});
