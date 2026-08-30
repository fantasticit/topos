/**
 * **展示面真的走到了界面那条线上**（`topos-expert-market` 第 6 / 7 步的 Wire）。
 *
 * schema 扩容 + 纯函数全绿 **≠ 功能在产线生效**：本仓库真出现过「有实现、有用例、
 * 有导出，全仓零调用者」。这份用例钉的是产线那条 RPC——界面唯一的入口。
 *
 * 两条线，两个判据：
 *
 *  1. `expert.list` 那一栏描述**是用户面的那句话**（`displayDescription`），
 *     没写才逐字回退到 `description`。D1 的整条裁决在这里兑现：给模型的那句
 *     「只读，不改动任何文件」不该原样印在卡片上。**预制的那几份两句话都写了**，
 *     因此这条走的是正路而不是回退路；回退那一半由用户自己写的那份守着（上一条）。
 *  2. `team.read` 除了团章原文，还给得出**一份列得出人名与职业的名单**。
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
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-expert-display-'));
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

interface ListedExpert {
  readonly name: string;
  readonly description?: string;
  readonly displayName?: string;
  readonly profession?: string;
  readonly tags?: readonly string[];
  readonly quickPrompts?: readonly string[];
  readonly category?: string;
}

function entryOf(listed: unknown, name: string): ListedExpert | undefined {
  return (listed as readonly ListedExpert[]).find((item) => item.name === name);
}

describe('expert.list 给的是用户面那句话', () => {
  it('写了 displayDescription 就用它，模型面那句话不出现在界面清单里', async () => {
    const host = await openHost();
    try {
      await rpc(host, '@topos/plugin-subagent.expert-write', {
        name: '审稿人',
        body: JSON.stringify({
          name: '审稿人',
          description: '审稿人：按给定判据逐条核对，分错/缺/可改进三类报回。只读，不代改。',
          displayDescription: '帮你把一份稿子挑一遍毛病',
          profession: '审稿人',
          displayName: '老审',
          tools: ['Read'],
        }),
      });

      const entry = entryOf(await rpc(host, '@topos/plugin-subagent.expert-list'), '审稿人');

      expect(entry?.description).toBe('帮你把一份稿子挑一遍毛病');
      expect(entry?.displayName).toBe('老审');
      expect(entry?.profession).toBe('审稿人');
    } finally {
      host.dispose();
    }
  });

  /**
   * **预制专家那七栏展示面真的走完了这条 RPC**（第 6 步的 Wire）。
   *
   * 判据落在真的 RPC 上而不是 `expertDisplayOf` 上：纯函数全绿只证明"回退会回退"，
   * 证明不了"界面拿到的那份 JSON 里真有 `tags`"。而这一段最容易断的地方恰恰在
   * 序列化那一层——`listedExpertOf` 对空表是**不发**（`tags: []` 与"有标签但一条
   * 都没有"在界面上同形），于是一份忘了写 `tags` 的资产在这条线上**静默少一栏**，
   * 没有任何一处会报错。
   */
  it('预制专家的人名、职业、擅长领域、试试这样问我与分类都到得了界面清单', async () => {
    const host = await openHost();
    try {
      const listed = await rpc(host, '@topos/plugin-subagent.expert-list');
      const read = (await rpc(host, '@topos/plugin-subagent.expert-read', {
        name: 'researcher',
      })) as { body: string };
      const declared = JSON.parse(read.body) as {
        description: string;
        displayDescription: string;
        profession: string;
        displayName: string;
        category: string;
        tags: readonly string[];
        quickPrompts: readonly string[];
      };
      const entry = entryOf(listed, 'researcher');

      expect(entry?.description).toBe(declared.displayDescription);
      expect(entry?.description).not.toBe(declared.description);
      // 职业来自资产自己的 profession——那是它的唯一真相源（裁决①）
      expect(entry?.profession).toBe(declared.profession);
      expect(entry?.displayName).toBe(declared.displayName);
      expect(entry?.category).toBe(declared.category);
      expect(entry?.tags).toEqual(declared.tags);
      expect(entry?.quickPrompts).toEqual(declared.quickPrompts);
    } finally {
      host.dispose();
    }
  });

  /**
   * 一份**读不出来的**配置不该让整份清单塌掉——那正是"清单突然变短"这类
   * 没有任何现象的故障。展示面读不出来时，退回抠描述那条老路。
   */
  it('一份坏掉的专家配置只是自己没有展示面，不会把整份清单带塌', async () => {
    const host = await openHost();
    try {
      await rpc(host, '@topos/plugin-subagent.expert-write', {
        name: '坏的',
        body: '{ 这不是 JSON',
      });

      const listed = (await rpc(
        host,
        '@topos/plugin-subagent.expert-list',
      )) as readonly ListedExpert[];

      expect(listed.some((item) => item.name === '坏的')).toBe(true);
      expect(entryOf(listed, 'researcher')?.description ?? '').not.toBe('');
    } finally {
      host.dispose();
    }
  });
});

describe('team.read 给得出一份列得出人的名单', () => {
  it('内置团队的名单里，主理人在第一位，每一位都有人名与职业', async () => {
    // 随仓预制的团队搬进了专家包（口子 ⑭ 的了结）：`research-team` 那份 `TEAM.md`
    // 退役，同一个团队现在是 `gpt-researcher-team`，团章是主理人的正文。
    const host = await openHost();
    try {
      const read = (await rpc(host, '@topos/plugin-team.team-read', {
        name: 'gpt-researcher-team',
      })) as {
        body: string | null;
        display?: {
          members?: readonly { displayName: string; profession: string; role: string }[];
        };
      };
      const members = read.display?.members ?? [];

      expect(typeof read.body).toBe('string');
      expect(members.length).toBeGreaterThan(1);
      expect(members[0]?.role).toBe('leader');
      expect(members.filter((one) => one.displayName === '' || one.profession === '')).toEqual([]);
    } finally {
      host.dispose();
    }
  });

  /**
   * 主理人那一行的人名与职业**来自清单的 `members[]`**。
   *
   * 换过一次来源，而性质没变：从前它只能来自专家资产的 `profession`（`TEAM.md` 里
   * 团长只有一个专家名），现在专家团包的清单自己就写着「顾全之 · 研究主编」，经
   * `teamFromExpertPackage` 落到 `TeamConfig` 上。判据仍然是**不许露出英文标识**——
   * 那正是团队详情最上面那一行会写着 `research-chief-editor` 的那种失败。
   */
  it('主理人显示的是清单里的中文人名与职业，不是英文标识', async () => {
    const host = await openHost();
    try {
      const read = (await rpc(host, '@topos/plugin-team.team-read', {
        name: 'gpt-researcher-team',
      })) as {
        display?: {
          members?: readonly { expert: string; displayName: string; profession: string }[];
        };
      };
      const leader = read.display?.members?.[0];

      expect(leader?.expert).toBe('research-chief-editor');
      expect(leader?.profession).toBe('研究主编');
      expect(leader?.displayName).toBe('顾全之');
    } finally {
      host.dispose();
    }
  });

  it('查无此团时没有名单，也不冒充一份空名单', async () => {
    const host = await openHost();
    try {
      const read = (await rpc(host, '@topos/plugin-team.team-read', { name: '查无此团' })) as {
        body: string | null;
        display?: unknown;
      };

      expect(read.body).toBeNull();
      expect(read.display ?? null).toBeNull();
    } finally {
      host.dispose();
    }
  });
});

/**
 * **`team.list` 也要说得出团队叫什么。**
 *
 * `/` 唤起的那份清单此前把团队写成一排目录名（`gpt-researcher-team`），副标题是
 * 「内置」——而团章里明明写着团名与一句介绍。专家那一档（`expert.list`）早就把
 * 展示面报上来了，团队这一档一直没有，于是同一份清单里两类东西一类有名字、
 * 一类只有标识。
 */
describe('team.list 带着团队自己的展示面', () => {
  it('工作区自己写的团章，团名与介绍都报得出来', async () => {
    const host = await openHost();
    try {
      const workspace = await host.workspaceOf('w1');
      await workspace.process.docs.write(
        path.join(workspace.scope.paths.teams, 'review', 'TEAM.md'),
        [
          '---',
          'name: review',
          'description: 把变更评审到可以合并',
          'displayName: 评审团',
          'leader: planner',
          '---',
          '',
          '## 团章',
          '',
          '按判据审。',
          '',
          '## 成员',
          '',
          '- 审阅: reviewer',
          '',
        ].join('\n'),
      );

      const listed = (await rpc(host, '@topos/plugin-team.team-list')) as {
        names: string[];
        displays?: { name: string; displayName?: string; description?: string }[];
      };
      const shown = listed.displays?.find((one) => one.name === 'review');

      expect(listed.names).toEqual(['review']);
      expect(shown?.displayName).toBe('评审团');
      expect(shown?.description).toBe('把变更评审到可以合并');
    } finally {
      host.dispose();
    }
  });

  /**
   * **随仓预制的那几个同样带着**：它们是专家团包（团章是主理人的正文），
   * 展示面在包清单里，与手写团章走的是两条不同的解析路。
   */
  it('随仓预制的专家团报的是中文团名，不是包目录名', async () => {
    const host = await openHost();
    try {
      const listed = (await rpc(host, '@topos/plugin-team.team-list')) as {
        builtin: string[];
        displays?: { name: string; displayName?: string }[];
      };
      const shown = listed.displays?.find((one) => one.name === 'gpt-researcher-team');

      expect(listed.builtin).toContain('gpt-researcher-team');
      expect(shown?.displayName).toBe('深度研究团队');
    } finally {
      host.dispose();
    }
  });

  /**
   * **一份坏掉的团章不该让整份清单塌掉**，也不该让它自己从清单上消失——用户得看得见
   * 它才改得动它。解析不出来时这一位缺席，名字仍在。
   */
  it('团章坏掉时它仍在清单里，只是没有展示面', async () => {
    const host = await openHost();
    try {
      const workspace = await host.workspaceOf('w1');
      await workspace.process.docs.write(
        path.join(workspace.scope.paths.teams, '坏团', 'TEAM.md'),
        '这不是一份团章',
      );

      const listed = (await rpc(host, '@topos/plugin-team.team-list')) as {
        names: string[];
        displays?: { name: string; displayName?: string }[];
      };

      expect(listed.names).toContain('坏团');
      expect(listed.displays?.find((one) => one.name === '坏团')?.displayName).toBeUndefined();
    } finally {
      host.dispose();
    }
  });
});
