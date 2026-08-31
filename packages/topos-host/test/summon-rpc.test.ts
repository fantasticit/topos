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

import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';
import { hostAssetSelection } from '@/plugin-asset-selection.js';
import { readAssetCatalog } from './asset-catalog-support.js';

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

async function writeTeam(workspace: WorkspaceContext, name: string, body: string): Promise<void> {
  await workspace.process.docs.write(path.join(workspace.scope.paths.teams, name, 'TEAM.md'), body);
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
  await withHost(
    async (host: ToposHost) => {
      await provisionModel(host);
      await openWorkspace(host);
      const workspace = await host.workspaceOf('w1');
      await writeTeam(workspace, 'review', TEAM_MD);
      await host.createSession('s1', 'w1');
      await run(host, workspace);
    },
    env === undefined ? {} : { env },
  );
}

describe('控制面：召唤', () => {
  it('summon.remove 删除工作区专家团并立即从目录清单消失', async () => {
    await withSession(async (host, workspace) => {
      const removed = resultOf(
        await call(host, '@topos/plugin-team.remove', {
          workspaceId: 'w1',
          kind: 'team',
          id: 'review',
        }),
      );
      const listed = await readAssetCatalog(host);

      expect(removed).toEqual({
        id: 'review',
        kind: 'team',
        removed: true,
        restartRequired: false,
      });
      expect(existsSync(path.join(workspace.scope.paths.teams, 'review'))).toBe(false);
      expect(listed.teams.map((one) => one.id)).not.toContain('review');
    });
  });

  it('列得出专家与专家团两批，随仓预制的专家在里面', async () => {
    await withSession(async (host) => {
      const listed = await readAssetCatalog(host);
      const experts = listed.experts.map((one) => one.id);
      const teams = listed.teams.map((one) => one.id);

      expect(experts).toContain('ui-designer');
      // 专家团两半都要列：专家包里的那种，与 `TEAM.md` 那种（含用户自己写的）。
      expect(teams).toEqual(expect.arrayContaining(['product-strategy-team', 'review']));
      // 一个包只能出现在它自己那一栏里——摆错栏的话用户点进去看到的是另一种东西。
      expect(experts).not.toContain('product-strategy-team');
    });
  });

  it('列出来的每一条都带着它自带的技能名，界面据此说得出「召唤后才可用」', async () => {
    await withSession(async (host) => {
      const listed = await readAssetCatalog(host);
      const found = listed.experts.find((one) => one.id === 'ui-designer');

      // **带命名空间**：模型在清单里看到的与用户在这里看到的必须是同一个名字。
      expect(found?.skills).toEqual(expect.arrayContaining(['ui-designer/impeccable']));
    });
  });

  it('召唤一个专家之后 summon.current 报得出来，且真的落了盘', async () => {
    await withSession(async (host, workspace) => {
      await call(host, '@topos/plugin-subagent.select', {
        workspaceId: 'w1',
        sessionId: 's1',
        kind: 'expert',
        id: 'ui-designer',
      });
      const current = resultOf(
        await call(host, '@topos/plugin-subagent.current', {
          workspaceId: 'w1',
          sessionId: 's1',
        }),
      );

      expect(current.summoned).toEqual({
        kind: 'expert',
        id: 'ui-designer',
        provider: '@topos/plugin-subagent',
      });
      // 判据也落在状态本身：只看 RPC 回声证明不了它落了盘。
      expect(await hostAssetSelection(host, workspace, 's1')).toEqual({
        kind: 'expert',
        id: 'ui-designer',
        provider: '@topos/plugin-subagent',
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
      await call(host, '@topos/plugin-team.select', {
        workspaceId: 'w1',
        sessionId: 's1',
        kind: 'team',
        id: 'review',
      });
      await call(host, '@topos/plugin-subagent.select', {
        workspaceId: 'w1',
        sessionId: 's1',
        kind: 'expert',
        id: 'ui-designer',
      });
      const teamGone = resultOf(
        await call(host, '@topos/plugin-subagent.current', {
          workspaceId: 'w1',
          sessionId: 's1',
        }),
      );

      await call(host, '@topos/plugin-team.select', {
        workspaceId: 'w1',
        sessionId: 's1',
        kind: 'team',
        id: 'review',
      });
      const nowTeam = resultOf(
        await call(host, '@topos/plugin-team.current', {
          workspaceId: 'w1',
          sessionId: 's1',
        }),
      );

      expect(teamGone.summoned).toMatchObject({ kind: 'expert', id: 'ui-designer' });
      expect(nowTeam.summoned).toEqual({
        kind: 'team',
        id: 'review',
        provider: '@topos/plugin-team',
      });
    });
  });

  it('团队选择通过自身控制贡献落盘，共享选择事实不分叉', async () => {
    await withSession(async (host) => {
      await call(host, '@topos/plugin-team.select', {
        workspaceId: 'w1',
        sessionId: 's1',
        kind: 'team',
        id: 'review',
      });

      const current = resultOf(
        await call(host, '@topos/plugin-team.current', {
          workspaceId: 'w1',
          sessionId: 's1',
        }),
      );

      expect(current.summoned).toEqual({
        kind: 'team',
        id: 'review',
        provider: '@topos/plugin-team',
      });
    });
  });

  it('召唤一个不存在的当场拒，并列出可选项', async () => {
    await withSession(async (host) => {
      const reply = await call(host, '@topos/plugin-subagent.select', {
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
   * 运行侧的过期引用由子代理包的真实 runtime contribution 用例独立守护。
   *
   * 判据落在**错误码**上，不是「有没有 error」：后者被任何一次失败满足——参数校验
   * 挂了、工作区没开、方法名打错，都是 `'error' in reply` 为真，而这条要证明的是
   * **它以"查无此人"被拒**。`data.code` 是宿主给出的那个稳定标识
   * （`control.ts` 的 `failure()`：`rpcFailure(id, rpcCode, message, { code })`）。
   */
  it('kind 与那个包的声明对不上时也拒——「它是一位专家还是一个团」不能有两个答案', async () => {
    await withSession(async (host) => {
      const reply = await call(host, '@topos/plugin-subagent.select', {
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
        await call(host, '@topos/plugin-subagent.clear', { workspaceId: 'w1', sessionId: 's1' });
        const current = resultOf(
          await call(host, '@topos/plugin-subagent.current', {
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
      await call(host, '@topos/plugin-subagent.select', {
        workspaceId: 'w1',
        sessionId: 's1',
        kind: 'expert',
        id: 'ui-designer',
      });
      await call(host, '@topos/plugin-subagent.clear', { workspaceId: 'w1', sessionId: 's1' });

      const records = await openSessionLog({ store: workspace.events, sessionId: 's1' }).records();
      const summons = records
        .map((one) => one.value)
        .filter((one) => one.type === 'extension' && one.extType === 'summon.selected');

      expect(summons.map((one) => (one as { payload: unknown }).payload)).toEqual([
        { summoned: { kind: 'expert', id: 'ui-designer', provider: '@topos/plugin-subagent' } },
        { summoned: null },
      ]);
    });
  });
});
