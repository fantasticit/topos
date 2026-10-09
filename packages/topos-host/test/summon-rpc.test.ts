/**
 * **控制面的召唤**（`topos-expert-market` D4 / 第 8 步）：界面靠这四条方法列出可召唤
 * 的、召唤一个、取消召唤、读当前带着谁。
 *
 * 它**不能**做成 mention。`AppComposer.tsx` 把这条界线写死过一次：
 *
 * > 技能与专家选中后插一段 `@skill{x}` 文本，模型可看可不看；团队是一次真的状态变更。
 *
 * 召唤和团队一样是**状态变更**——它决定这一轮装不装那份人格、进不进那几份技能，
 * 两样都在装配那一刻定死。照 mention 做出来的效果是「用户点了召唤，界面上有个漂亮
 * 的芯片，而运行时一切照旧」，且不报错。
 */
import type { WorkspaceContext } from '@topos/core';
import { openSessionLog } from '@topos/core';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import type { LoadedExpertPackage } from '@topos/core';
import { expertPackageProjectionContribution } from '@topos/plugin-node-api';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';

import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';
import { readSessionSummon } from '@/session-team.js';
import { teamsDirOf } from '@topos/plugin-team/node';
import { summonedPackageOf } from '@/summon.js';

import { openWorkspace, provisionModel, withHost } from './support.js';

const TEAM_MD = [
  '---',
  'name: review',
  'description: 评审团',
  'leader: planner',
  '---',
  '',
  '## 团章',
  '',
  '把变更评审到可以合并。',
  '',
  '## 成员',
  '',
  '- 审阅: reviewer',
  '',
].join('\n');

/** 同一支队伍，另外写了「试试这样问我」那几句。 */
const GUIDED_TEAM_MD = [
  '---',
  'name: guided',
  'description: 带引导语的评审团',
  'leader: planner',
  'quickPrompts: 帮我评审这次变更, 看看有没有阻断项',
  '---',
  '',
  '## 团章',
  '',
  '把变更评审到可以合并。',
  '',
  '## 成员',
  '',
  '- 审阅: reviewer',
  '',
].join('\n');

async function writeTeam(workspace: WorkspaceContext, name: string, body: string): Promise<void> {
  await workspace.process.docs.write(
    path.join(teamsDirOf(workspace.scope.paths), name, 'TEAM.md'),
    body,
  );
}

function resultOf(reply: unknown): Record<string, unknown> {
  const value = (reply as { result?: unknown }).result;
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

let nextId = 0;

function call(host: ToposHost, method: string, params: Record<string, unknown>): Promise<unknown> {
  nextId += 1;
  return dispatchControl(host, { jsonrpc: '2.0', id: nextId, method, params });
}

/** 一条会话，工作区里另铺一个手写团队。 */
async function withSession(
  run: (host: ToposHost, workspace: WorkspaceContext) => Promise<void>,
  env?: Readonly<Record<string, string | undefined>>,
): Promise<void> {
  const pluginContributions = createPluginContributionRegistry();
  pluginContributions.register(
    { id: '@fixture/catalog', version: '1.0.0', generation: 1 },
    'expert-package-projection',
    'fixture-fields',
    expertPackageProjectionContribution({
      project: ({ manifest }) => ({
        catalogItems: manifest.id === 'ui-designer' ? ['ui-designer/guide'] : [],
      }),
    }),
  );
  await withHost(
    async (host: ToposHost) => {
      await provisionModel(host);
      await openWorkspace(host);
      const workspace = await host.workspaceOf('w1');
      await writeTeam(workspace, 'review', TEAM_MD);
      await host.createSession('s1', 'w1');
      await run(host, workspace);
    },
    { ...(env === undefined ? {} : { env }), pluginContributions },
  );
}

describe('控制面：召唤', () => {
  it('summon.remove 删除工作区专家团并立即从目录清单消失', async () => {
    await withSession(async (host, workspace) => {
      const removed = resultOf(
        await call(host, 'summon.remove', {
          workspaceId: 'w1',
          kind: 'team',
          id: 'review',
        }),
      );
      const listed = resultOf(await call(host, 'summon.list', { workspaceId: 'w1' }));

      expect(removed).toEqual({
        id: 'review',
        kind: 'team',
        removed: true,
        restartRequired: false,
      });
      expect(existsSync(path.join(teamsDirOf(workspace.scope.paths), 'review'))).toBe(false);
      expect((listed.teams as { id: string }[]).map((one) => one.id)).not.toContain('review');
    });
  });

  it('列得出专家与专家团两批，随仓预制的专家在里面', async () => {
    await withSession(async (host) => {
      const listed = resultOf(await call(host, 'summon.list', { workspaceId: 'w1' }));
      const experts = (listed.experts as { id: string }[]).map((one) => one.id);
      const teams = (listed.teams as { id: string }[]).map((one) => one.id);

      expect(experts).toContain('ui-designer');
      // 专家团两半都要列：专家包里的那种，与 `TEAM.md` 那种（含用户自己写的）。
      expect(teams).toEqual(expect.arrayContaining(['product-strategy-team', 'review']));
      // 一个包只能出现在它自己那一栏里——摆错栏的话用户点进去看到的是另一种东西。
      expect(experts).not.toContain('product-strategy-team');
    });
  });

  /**
   * **「试试这样问我」从 `TEAM.md` 一路走到了 `summon.list`。**
   *
   * 这一栏此前只有专家那一路给得出，团队那一路恒是空表——于是同一张目录页上
   * 专家卡有开场白、团队卡永远没有，而没有任何一处说得出为什么。判据落在
   * **作者写下的那两句本身**：只断言"不是空表"的话，一个把它填成别人那几句的
   * 实现照样能过。
   */
  it('TEAM.md 里写的 quickPrompts 原样出现在 summon.list 的团队条目上', async () => {
    await withSession(async (host, workspace) => {
      await writeTeam(workspace, 'guided', GUIDED_TEAM_MD);

      const listed = resultOf(await call(host, 'summon.list', { workspaceId: 'w1' }));
      const teams = listed.teams as { id: string; quickPrompts: readonly string[] }[];

      expect(teams.find((one) => one.id === 'guided')?.quickPrompts).toEqual([
        '帮我评审这次变更',
        '看看有没有阻断项',
      ]);
      /*
       * **没写的那支仍是空表**（不是 `undefined`）：`SummonListing.quickPrompts`
       * 恒是表这条约定一个字没改，界面按长度决定画不画那一节。
       */
      expect(teams.find((one) => one.id === 'review')?.quickPrompts).toEqual([]);
    });
  });

  it('团队成员清单带出 Agent 档案配置的运行环境，供后续 @ 时辨认', async () => {
    await withSession(async (host, workspace) => {
      await workspace.process.docs.write(
        path.join(workspace.scope.paths.dir, 'agents', 'claude-reviewer.json'),
        JSON.stringify({
          id: 'claude-reviewer',
          displayName: '本机评审',
          description: '在本机评审变更',
          instructions: '逐项核对',
          expert: 'reviewer',
          tools: [],
          runtime: { kind: 'local-cli', provider: 'claude', command: '/opt/bin/claude' },
        }),
      );
      const listed = resultOf(await call(host, 'summon.list', { workspaceId: 'w1' }));
      const team = (listed.teams as { id: string; members: Record<string, unknown>[] }[]).find(
        (one) => one.id === 'review',
      );
      const member = team?.members.find((one) => one.id === '审阅');

      expect(member?.expert).toBe('reviewer');
      expect(member?.execution).toEqual({ kind: 'local-cli', provider: 'claude' });
      expect(JSON.stringify(member)).not.toContain('/opt/bin/claude');
    });
  });

  it('列出来的每一条都合并已激活插件的专家包投影', async () => {
    await withSession(async (host) => {
      const listed = resultOf(await call(host, 'summon.list', { workspaceId: 'w1' }));
      const found = (listed.experts as { id: string; catalogItems: string[] }[]).find(
        (one) => one.id === 'ui-designer',
      );

      expect(found?.catalogItems).toEqual(expect.arrayContaining(['ui-designer/guide']));
    });
  });

  it('召唤一个专家之后 summon.current 报得出来，且真的落了盘', async () => {
    await withSession(async (host, workspace) => {
      await call(host, 'summon.select', {
        workspaceId: 'w1',
        sessionId: 's1',
        kind: 'expert',
        id: 'ui-designer',
      });
      const current = resultOf(
        await call(host, 'summon.current', {
          workspaceId: 'w1',
          sessionId: 's1',
        }),
      );

      expect(current.summoned).toEqual({ kind: 'expert', id: 'ui-designer' });
      // 判据也落在状态本身：只看 RPC 回声证明不了它落了盘。
      expect(await readSessionSummon(workspace, 's1', host.env)).toEqual({
        kind: 'expert',
        id: 'ui-designer',
      });
    });
  });

  /**
   * **互斥的两个方向都要验**。只验一个方向的话，一份"选专家时清团队、选团队时不清
   * 专家"的实现照样能过，而那时这一段会话同时带着两个人——「被召唤的专家算不算团队
   * 成员」当场没有答案。
   */
  it('选专家自动清团队，选团队自动清专家', async () => {
    await withSession(async (host) => {
      await call(host, 'summon.select', {
        workspaceId: 'w1',
        sessionId: 's1',
        kind: 'team',
        id: 'review',
      });
      await call(host, 'summon.select', {
        workspaceId: 'w1',
        sessionId: 's1',
        kind: 'expert',
        id: 'ui-designer',
      });
      const teamGone = resultOf(
        await call(host, 'summon.current', {
          workspaceId: 'w1',
          sessionId: 's1',
        }),
      );

      await call(host, 'summon.select', {
        workspaceId: 'w1',
        sessionId: 's1',
        kind: 'team',
        id: 'review',
      });
      const nowTeam = resultOf(
        await call(host, 'summon.current', {
          workspaceId: 'w1',
          sessionId: 's1',
        }),
      );

      expect(teamGone.summoned).toEqual({ kind: 'expert', id: 'ui-designer' });
      expect(nowTeam.summoned).toEqual({ kind: 'team', id: 'review' });
    });
  });

  it('召唤一个不存在的当场拒，并列出可选项', async () => {
    await withSession(async (host) => {
      const reply = await call(host, 'summon.select', {
        workspaceId: 'w1',
        sessionId: 's1',
        kind: 'expert',
        id: '查无此人',
      });

      // 静默退回"不带"会让用户以为自己带着那位专家，而模型收到的是宿主的人格。
      expect('error' in (reply as object)).toBe(true);
      expect(JSON.stringify(reply)).toContain('ui-designer');
    });
  });

  /**
   * **这条打到的是 `assertSummonable`，不是 `summonedPackageOf`。**
   *
   * 两个函数都比对 `kind`，而这条走的是 RPC，`summon.select` 在
   * `assertSummonable` 那一步就按 `kind` 取了不同的那一桶（`summonableExperts`
   * 只吐 `kindOf === 'expert'` 的包），于是根本走不到装配那一侧。
   * `summonedPackageOf` 上那道闸另有一条直接喂纯函数的用例守着（见文件末尾）。
   *
   * 判据落在**错误码**上，不是「有没有 error」：后者被任何一次失败满足——参数校验
   * 挂了、工作区没开、方法名打错，都是 `'error' in reply` 为真，而这条要证明的是
   * **它以"查无此人"被拒**。`data.code` 是宿主给出的那个稳定标识
   * （`control.ts` 的 `failure()`：`rpcFailure(id, rpcCode, message, { code })`）。
   */
  it('kind 与那个包的声明对不上时也拒——「它是一位专家还是一个团」不能有两个答案', async () => {
    await withSession(async (host) => {
      const reply = await call(host, 'summon.select', {
        workspaceId: 'w1',
        sessionId: 's1',
        kind: 'expert',
        id: 'product-strategy-team',
      });

      expect((reply as { error?: { data?: { code?: string } } }).error?.data?.code).toBe(
        'SUMMON_NOT_FOUND',
      );
    });
  });

  it('取消召唤压过 TOPOS_TEAM，而不是退回它', async () => {
    await withSession(
      async (host) => {
        await call(host, 'summon.clear', { workspaceId: 'w1', sessionId: 's1' });
        const current = resultOf(
          await call(host, 'summon.current', {
            workspaceId: 'w1',
            sessionId: 's1',
          }),
        );

        expect(current.summoned).toBeNull();
      },
      { TOPOS_TEAM: 'gpt-researcher-team' },
    );
  });

  /**
   * **召唤是一个用户动作，它要留在会话日志里**（D4 的第三个边界）。
   *
   * 走 `extension` 信封而不是新加一种会话事件类型：协议 v1 已冻结，加东西只准抬次
   * 版本，而这里够不上。**投影层给消息带上说话者是另一件事，本轮不做**（那要改
   * `session/derive.ts`，影响面远大于加一个事件类型）——「重放拿得回当时的提示词」
   * 这件事 `system.prompt` 已经免费提供：换专家 → persona 节内容变 → 指纹变 →
   * append 一条新的。
   */
  it('召唤与取消都在会话日志里留了一条 extension 事件', async () => {
    await withSession(async (host, workspace) => {
      await call(host, 'summon.select', {
        workspaceId: 'w1',
        sessionId: 's1',
        kind: 'expert',
        id: 'ui-designer',
      });
      await call(host, 'summon.clear', { workspaceId: 'w1', sessionId: 's1' });

      const records = await openSessionLog({ store: workspace.events, sessionId: 's1' }).records();
      const summons = records
        .map((one) => one.value)
        .filter((one) => one.type === 'extension' && one.extType === 'summon.selected');

      expect(summons.map((one) => (one as { payload: unknown }).payload)).toEqual([
        { summoned: { kind: 'expert', id: 'ui-designer' } },
        { summoned: null },
      ]);
    });
  });
});

/**
 * `summonedPackageOf` 的 `kind` 比对，**直接喂纯函数**。
 *
 * ## 为什么必须单独有这一条
 *
 * 实测：把 `summon.ts:356` 的 `&& kindOf(one.manifest) === ref.kind` 删掉再跑
 * `topos-host` 全量——**107 个文件 583 条，零红**。而那道闸自己的文档注释
 * （`summon.ts:340-346`）逐字写着它防的是「`{ kind:'expert', id:'product-strategy-team' }`
 * 会召唤出一个团的主理人」。上面那条 `summon.select` 的用例看起来在守它，
 * 实际打到的是**另一个函数** `assertSummonable`——那条路按 `kind` 先取了不同的一桶，
 * 根本走不到装配这一侧。
 *
 * ## 它今天可达吗：可达，但只在**状态过期**这一路上
 *
 * 走 RPC 的都过了 `assertSummonable`；`TOPOS_TEAM` 那一路 `kind` 恒为 `team`。
 * 但 `summonOf` 读的是**落了盘的会话状态**（`readSessionSummon`），它是上一次
 * 召唤时写下的：那之后包被升级、`expert.json` 的 `kind` 从 `agent` 改成 `team`
 * （或者反过来），盘上那条引用与包的声明就对不上了。这道闸是那一刻唯一说得出
 * 「对不上号」的地方——所以它**不是纵深冗余，是真的有人会撞上**，只是撞上的
 * 入口不是 RPC。
 *
 * 因此选的是「补用例」而不是「改注释说它不可达」：注释说的那件事是真的，
 * 缺的只是一条守着它的断言。
 *
 * **假包只填这个函数读的那两栏**（`manifest.id` / `manifest.kind`）。补齐整份
 * `LoadedExpertPackage` 只会让"这条用例到底在问什么"淹在噪音里；读不到的字段
 * 一旦被读，类型转换会当场以 `undefined` 炸掉，不会静默给出错误答案。
 */
function fakePackage(id: string, kind: 'agent' | 'team'): LoadedExpertPackage {
  return { manifest: { id, kind } } as unknown as LoadedExpertPackage;
}

describe('summonedPackageOf：kind 与包的声明必须一致', () => {
  const packages = [fakePackage('solo-expert', 'agent'), fakePackage('the-team', 'team')];

  it('id 对上、kind 也对上时取到那个包', () => {
    expect(summonedPackageOf(packages, { kind: 'expert', id: 'solo-expert' })).toBe(packages[0]);
    expect(summonedPackageOf(packages, { kind: 'team', id: 'the-team' })).toBe(packages[1]);
  });

  /**
   * **这条才是那道闸本身。** 删掉 `kindOf(one.manifest) === ref.kind` 之后，
   * 下面两行各会取到一个包——一个团的主理人被当成"专家"装上，界面上它挂在
   * 「专家」那一栏，而"它是一位专家还是一个团"从此有两个答案。
   */
  it('id 对上但 kind 对不上时查无此人——一个团不许被当成专家召唤', () => {
    expect(summonedPackageOf(packages, { kind: 'expert', id: 'the-team' })).toBeUndefined();
    expect(summonedPackageOf(packages, { kind: 'team', id: 'solo-expert' })).toBeUndefined();
  });
});

/**
 * **一份读不动的档案不许把召唤目录整个拖下水。**
 *
 * 这条路是用户第一眼看到的：`/` 目录在输入框一打开就取。真实现场里 `agents/` 下留着
 * 一份 `provider: "claude-code"` 的旧名档案（撤掉的「本机发现」当初写下的），
 * 解析拒收它之后这一抛原样上屏——**输入框顶上一条红，而不是某个设置页里的红**。
 *
 * 判的是**目录照常取得出来且其余条目还在**。这条与 `agent-rpc` 那一侧同形但不可
 * 互相替代：变异检验当场量过，把接缝的兜底拿掉时 `summon-rpc` 全绿——这条路当时
 * 一个字都没被守着。
 */
it('存量旧名档案读不动时，召唤目录照常取得出来', async () => {
  await withSession(async (host, workspace) => {
    await workspace.process.docs.write(
      path.join(workspace.scope.paths.dir, 'agents', 'local-claude-code.json'),
      JSON.stringify({
        id: 'local-claude-code',
        displayName: 'Claude Code',
        description: '旧名档案',
        instructions: '照常执行。',
        expert: 'local-claude-code',
        tools: [],
        runtime: { kind: 'local-cli', provider: 'claude-code', command: '/opt/bin/claude' },
      }),
    );

    const reply = await call(host, 'summon.list', { workspaceId: 'w1' });

    const seen = reply as { error?: unknown };
    expect('error' in seen, JSON.stringify(seen.error)).toBe(false);
    const listed = resultOf(reply);
    /* 目录本身仍有内容——空表也"没抛"，那样这条就白守了。 */
    expect((listed.teams as readonly unknown[]).length).toBeGreaterThan(0);
  });
});

/**
 * **自建 Agent 与随仓专家在召唤目录里是同一种东西**（`topos-agent-identity` ux-03）。
 *
 * 此前工作区里自建的那些**一条都不在 `summon.list` 上**：同一张目录页上随仓的有脸、
 * 有擅长领域、有开场白，自己建的压根不出现——而用户的原话是「本质上就是原来的专家
 * 概念」。这一组守的是那三格身份数据从档案一路走到清单，以及**头像那一栏说得出
 * 它相对的是工作区还是包根**（D3：`summon.avatar` 按给没给 `id` 分叉，界面要据此
 * 决定传哪一个；说不出的后果是自建头像恒取不到，而取不到与"没设头像"在屏幕上同形）。
 */
async function writeProfile(
  workspace: WorkspaceContext,
  profile: Record<string, unknown>,
): Promise<void> {
  await workspace.process.docs.write(
    path.join(workspace.scope.paths.dir, 'agents', `${String(profile.id)}.json`),
    JSON.stringify(profile),
  );
}

function expertsOf(listed: Record<string, unknown>): Record<string, unknown>[] {
  return listed.experts as Record<string, unknown>[];
}

const BACKEND_ARCHITECT = {
  id: 'ws-backend-architect',
  displayName: '后端架构师',
  description: '深耕分布式系统和高并发架构，擅长将复杂业务转化为优雅技术方案',
  instructions: '先给方案再动手。',
  expert: 'backend-expert',
  tools: [],
  runtime: { kind: 'topos' },
  avatar: 'avatars/ws-backend-architect.png',
  tags: ['后端架构', '微服务'],
  quickPrompts: ['优化数据库架构和查询性能', '制定微服务拆分和服务治理方案'],
};

describe('召唤目录：自建 Agent', () => {
  it('自建 Agent 进专家那一栏，身份三格与头像一起带出来', async () => {
    await withSession(async (host, workspace) => {
      await writeProfile(workspace, BACKEND_ARCHITECT);

      const listed = resultOf(await call(host, 'summon.list', { workspaceId: 'w1' }));
      const card = expertsOf(listed).find((one) => one.id === 'ws-backend-architect');

      expect(card).toMatchObject({
        kind: 'expert',
        /*
         * **`lead` 是派活时用的那个专家名，不是档案标识。** 取成 `id` 不会报错，
         * 只会让「agent 名 → 头像」那张表（界面的 `avatarsByAgentOf`）对不上号，
         * 于是转录里那几条子代理行永远画兜底图标。
         */
        lead: 'backend-expert',
        displayName: '后端架构师',
        displayDescription: '深耕分布式系统和高并发架构，擅长将复杂业务转化为优雅技术方案',
        tags: ['后端架构', '微服务'],
        quickPrompts: ['优化数据库架构和查询性能', '制定微服务拆分和服务治理方案'],
        /*
         * **档案里写的是 `avatars/<id>.png`（相对档案目录），清单里必须多一层
         * `agents/`**：读那一侧（`readWorkspaceAvatar`）是相对工作区目录解析的。
         * 差这一层的后果是一条读不到的路径，而它与"没设头像"在屏幕上同形。
         */
        avatar: 'agents/avatars/ws-backend-architect.png',
        workspaceId: 'w1',
      });
      /*
       * **不许标成可删。** `summon.remove` 对 `source: 'package'` 的那一支去卸提供方
       * 插件，而自建 Agent 没有插件；删它走的是「Agent」页那条 `agent.remove`
       * （它还要连带清掉那份专家资产、挡住仍被小队引用的那些）。
       */
      expect(card?.removable).toBeUndefined();
    });
  });

  it('没设头像时不给 avatar 这个键——不许猜一条约定路径', async () => {
    await withSession(async (host, workspace) => {
      const bare = { ...BACKEND_ARCHITECT, id: 'plain-agent', expert: 'plain-agent' };
      delete (bare as Record<string, unknown>).avatar;
      delete (bare as Record<string, unknown>).tags;
      delete (bare as Record<string, unknown>).quickPrompts;
      await writeProfile(workspace, bare);

      const listed = resultOf(await call(host, 'summon.list', { workspaceId: 'w1' }));
      const card = expertsOf(listed).find((one) => one.id === 'plain-agent');

      /*
       * 猜一条 `agents/avatars/plain-agent.png` 出来，界面会去取一张不存在的图——
       * 而「没设头像」与「设了但文件丢了」从此分不开。三格都空的那一条仍然在表上，
       * 且 `tags` / `quickPrompts` 仍是空表（界面按长度决定画不画那两节）。
       */
      expect(card).toMatchObject({ id: 'plain-agent', tags: [], quickPrompts: [] });
      expect(card === undefined ? 'missing' : 'avatar' in card).toBe(false);
      /* 没头像的那一条也不该多出一个「这是自建的」以外的标记：`workspaceId` 照常在。 */
      expect(card?.workspaceId).toBe('w1');
    });
  });

  it('档案与随仓包同名时包那一份赢，目录里只出现一张卡', async () => {
    await withSession(async (host, workspace) => {
      await writeProfile(workspace, {
        ...BACKEND_ARCHITECT,
        id: 'ui-designer',
        expert: 'ui-designer',
        displayName: '我自己写的同名档案',
      });

      const listed = resultOf(await call(host, 'summon.list', { workspaceId: 'w1' }));
      const matched = expertsOf(listed).filter((one) => one.id === 'ui-designer');

      /*
       * 两张同名的卡召唤出来是同一个引用（`summon.select` 认的就是 id），用户没有
       * 任何办法判断该点哪一张。包那一份赢，与专家团那一路逐字同一条裁决。
       */
      expect(matched).toHaveLength(1);
      expect(matched[0]?.workspaceId).toBeUndefined();
      expect(matched[0]?.catalogItems).toEqual(expect.arrayContaining(['ui-designer/guide']));
    });
  });

  it('随仓专家那一侧一个字没变：没有 workspaceId，头像仍相对包根', async () => {
    await withSession(async (host, workspace) => {
      await writeProfile(workspace, BACKEND_ARCHITECT);

      const listed = resultOf(await call(host, 'summon.list', { workspaceId: 'w1' }));
      const packaged = expertsOf(listed).find((one) => one.id === 'ui-designer');

      /*
       * 这一条守的是"加了一路不许动另一路"：`workspaceId` 一旦无条件填上，
       * 界面会拿工作区那条路去取包里的图，41 张随仓头像同时消失。
       */
      expect(packaged?.workspaceId).toBeUndefined();
      expect(String(packaged?.avatar ?? '')).not.toContain('agents/');
    });
  });

  /**
   * **召唤得动，与随仓那些一视同仁。**
   *
   * 这一条只守**目录与落盘**那一半：进不进得了清单、落盘的引用是不是它自己的标识。
   * 另一半（召唤之后模型面上真的换成了它的人格）由
   * `summon-workspace-agent.test.ts` 守着——那条走的是真运行。
   */
  it('自建 Agent 召唤得下去，落盘的引用就是它自己的标识', async () => {
    await withSession(async (host, workspace) => {
      await writeProfile(workspace, BACKEND_ARCHITECT);

      const selected = resultOf(
        await call(host, 'summon.select', {
          workspaceId: 'w1',
          sessionId: 's1',
          kind: 'expert',
          id: 'ws-backend-architect',
        }),
      );

      expect(selected).toEqual({ summoned: { kind: 'expert', id: 'ws-backend-architect' } });
      expect(await readSessionSummon(workspace, 's1', host.env)).toEqual({
        kind: 'expert',
        id: 'ws-backend-architect',
      });
    });
  });
});
