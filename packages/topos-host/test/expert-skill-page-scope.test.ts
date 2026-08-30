/**
 * **技能是专家自己的：没召唤时，界面那两条路上一条都不该出现**
 * （`topos-expert-market` 第 5 步的另一半）。
 *
 * 模型那一侧已经有用例守着（`expert-package-wire.test.ts` / `summon-wire.test.ts`：
 * 没召唤时自带技能不进 `{{skillCatalog}}`）。界面这一侧走的是**另一条数据路**——
 * `skill.list` 这一条 RPC，而它同时喂两个地方：
 *
 *  - **技能页**（用户去那里找技能）；
 *  - **`/` 唤起清单**（`loadWorkspaceAssets` → `assetsOf` → `listedSkills` → `slashPicks`，
 *    全仓只有这一个来源，`topos-app` 那一侧有配套用例钉着）。
 *
 * 两处共用一条 RPC，因此判据落在这一条上：**它列的是「此刻取得到的」，
 * 不是「装着但这一刻看不见的」**。后者单独一条 `skill.dormant`，技能页那句
 * 「另有 N 个技能随已装专家提供，召唤后可用」用它。
 *
 * 合并两者的失败形态**不报错**：技能页上多出一批点开读不出正文的名字，`/` 里选中
 * 插一段 `@skill{document-skills/docx}` 的文本，而模型这一轮根本没有这份技能——
 * 它只会说"没有名为它的技能"。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { ToposHost } from '@/host.js';
import { dispatchControl } from '@/control.js';

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function openHost(): Promise<ToposHost> {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-expert-skill-scope-'));
  dirs.push(home);
  const host = new ToposHost({ home, homedir: home, env: {} });
  await host.createWorkspace('w1', 'w1');
  host.selectWorkspace('w1');
  return host;
}

async function rpc(host: ToposHost, method: string, params: unknown = {}): Promise<unknown> {
  const reply = (await dispatchControl(host, { jsonrpc: '2.0', id: 1, method, params })) as {
    result?: unknown;
    error?: { message?: string };
  };
  if (reply.error !== undefined) {
    throw new Error(reply.error.message ?? '调用失败');
  }
  return reply.result;
}

function namesOf(listed: unknown): string[] {
  return (listed as readonly { name: string }[]).map((one) => one.name);
}

/**
 * 随仓预制的自带技能里点名几个**裸名**。
 *
 * 断言要同时挡住两种漏法：带前缀漏出来（`document-skills/docx`）与**脱了前缀**
 * 漏出来（`docx`）。只查前缀的话，一个「把命名空间剥掉再列」的实现照样能过，
 * 而那正是撞名静默覆盖的入口——本仓自己也有一份叫 `research` 的技能。
 */
const OWN_SKILL_BARE = ['docx', 'pptx', 'impeccable', 'frontend-dev', 'browser-use'];

describe('专家自带的技能不进技能页那条清单', () => {
  it('skill.list 里一条都没有——带前缀的没有，脱了前缀的也没有', async () => {
    const host = await openHost();
    try {
      const names = namesOf(await rpc(host, '@topos/plugin-skill.list'));

      // 这条清单本身不是空的，否则下面两条断言在一个空表上恒真。
      expect(names).toContain('research');
      expect(names.filter((one) => one.includes('/'))).toEqual([]);
      for (const bare of OWN_SKILL_BARE) {
        expect(names).not.toContain(bare);
      }
    } finally {
      host.dispose();
    }
  });

  /**
   * **它们确实装着**——上一条不是因为这批技能压根没进来。这一条同时是技能页那句
   * 「另有 N 个」的数据源：把答案放在用户不会去的地方（专家详情里）等于没放。
   */
  it('skill.dormant 拿得到它们，名字带着「谁带来的」这个前缀', async () => {
    const host = await openHost();
    try {
      const dormant = (await rpc(host, '@topos/plugin-skill.dormant')) as {
        count: number;
        names: readonly string[];
      };

      expect(dormant.names).toContain('document-skills/docx');
      expect(dormant.count).toBe(dormant.names.length);
      expect(dormant.names.every((one) => one.includes('/'))).toBe(true);
    } finally {
      host.dispose();
    }
  });

  /**
   * **点开也读不到。** 清单里没有还不够：`skill.read` 若答得出正文，一个按名直读的
   * 界面（或一次手工调用）就能把没召唤的专家那份正文拿走。
   */
  it('skill.read 按名也读不出来——清单里没有不等于取不到', async () => {
    const host = await openHost();
    try {
      await expect(
        rpc(host, '@topos/plugin-skill.read', { name: 'document-skills/docx' }),
      ).rejects.toThrow();
      await expect(rpc(host, '@topos/plugin-skill.read', { name: 'docx' })).rejects.toThrow();
    } finally {
      host.dispose();
    }
  });
});
