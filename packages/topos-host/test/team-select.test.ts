/**
 * **控制面的团队选择**（`topos-team-runtime` tasks 4）。
 *
 * 桌面端 `+` 号里那一档走的就是这两个方法。它**不能**做成 mention：mention 只是
 * 写进用户消息的一段文本，模型可看可不看；而带不带团队决定的是这次运行装不装
 * 黑板、装不装编排权闸门、系统提示词里有没有团章——三样都在装配那一刻定死。
 * 照 mention 做出来的效果是"用户选了团队、界面上有个漂亮的芯片，而运行时一切照旧"，
 * 且不报错。
 */
import path from 'node:path';

import type { WorkspaceContext } from '@topos/core';
import { describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';
import { readSessionTeam } from '@/session-team.js';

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

describe('控制面：选团队', () => {
  it('选中之后会话上真的记下了，且 team.current 报得出来', async () => {
    await withHost(async (host) => {
      await provisionModel(host);
      await openWorkspace(host);
      const workspace = await host.workspaceOf('w1');
      await writeTeam(workspace, 'review', TEAM_MD);
      await host.createSession('s1', 'w1');

      const selected = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'team.select',
        params: { workspaceId: 'w1', sessionId: 's1', name: 'review' },
      });
      const current = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 2,
        method: 'team.current',
        params: { workspaceId: 'w1', sessionId: 's1' },
      });

      expect('error' in selected).toBe(false);
      expect(resultOf(current).name).toBe('review');
      // 判据也落在状态本身：只看 RPC 回声证明不了它落了盘。
      expect(await readSessionTeam(workspace, 's1', host.env)).toBe('review');
    });
  });

  it('选一个不存在的团队当场拒，并列出可选项', async () => {
    await withHost(async (host) => {
      await provisionModel(host);
      await openWorkspace(host);
      await writeTeam(await host.workspaceOf('w1'), 'review', TEAM_MD);
      await host.createSession('s1', 'w1');

      const reply = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'team.select',
        params: { workspaceId: 'w1', sessionId: 's1', name: '查无此团' },
      });

      // 静默退回单人会话会让用户以为自己在带队，而黑板上一个字都不会有。
      expect('error' in reply).toBe(true);
      expect(JSON.stringify(reply)).toContain('review');
    });
  });

  it('选"不带团队"落得下去，而不是回到"没选过"', async () => {
    await withHost(
      async (host) => {
        await provisionModel(host);
        await openWorkspace(host);
        await host.createSession('s1', 'w1');

        await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 1,
          method: 'team.select',
          params: { workspaceId: 'w1', sessionId: 's1', name: null },
        });
        const current = await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 2,
          method: 'team.current',
          params: { workspaceId: 'w1', sessionId: 's1' },
        });

        // 环境变量里点了名，但用户显式关掉了：关掉的东西不许自己回来。
        expect(resultOf(current).name).toBeNull();
      },
      { env: { TOPOS_TEAM: 'research-brief' } },
    );
  });

  /**
   * **列表要列全「选得动的那些」。**
   *
   * `team.list` 原本只扫工作区目录（刻意的：界面要看得见坏模板才能去修，也不该把
   * 内置团队混进工作区自己那一份）。但选择器要的是"我能选什么"，而包自带的三个
   * 团队是真的召集得起来的——不列出来，一个新工作区里选择器是空的，用户仍然测不到团队。
   *
   * 于是**两份分开列**，不是合成一份：混在一起就分不出"这个团队在不在我的工作区里"，
   * 而那正是原来那条注释守着的东西。
   */
  it('list 分开报工作区自己的与包自带的，两份都在', async () => {
    await withHost(async (host) => {
      await provisionModel(host);
      await openWorkspace(host);
      await writeTeam(await host.workspaceOf('w1'), 'review', TEAM_MD);

      const listed = resultOf(
        await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 1,
          method: 'team.list',
          params: { workspaceId: 'w1' },
        }),
      );

      expect(listed.names).toEqual(['review']);
      expect(listed.builtin).toEqual(expect.arrayContaining(['research-brief']));
      // 原来的字段一个字没变：它的消费者（`host-commands.ts` 的 listTeams）不必跟着改。
      expect(listed.names).not.toContain('research-brief');
    });
  });

  /**
   * **团章要读得出来。**
   *
   * 连接器页上的团队档是一份静态目录，而一个只能看见名字、点不开的目录说不出
   * 「这个团队是干什么的、里面有谁」——那正是用户要拿来决定这次带不带它的依据。
   *
   * 读的是 `workspace.teams`（叠加过内置那一层），因此**包自带的团队也读得到**：
   * 只认工作区目录的话，一个新工作区里每一张卡都点不开。
   */
  it('团章读得出来，包自带的那几个也读得到', async () => {
    await withHost(async (host) => {
      await provisionModel(host);
      await openWorkspace(host);
      await writeTeam(await host.workspaceOf('w1'), 'review', TEAM_MD);

      const own = resultOf(
        await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 1,
          method: 'team.read',
          params: { workspaceId: 'w1', name: 'review' },
        }),
      );
      const builtin = resultOf(
        await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 2,
          method: 'team.read',
          params: { workspaceId: 'w1', name: 'research-brief' },
        }),
      );

      expect(own.body).toBe(TEAM_MD);
      expect(typeof builtin.body).toBe('string');
      expect(String(builtin.body).length).toBeGreaterThan(0);
    });
  });

  /**
   * 读不到时给的是 `null`，**不是空串**：空串会被上游当成"这个团队的团章是空的"，
   * 而那与"根本没有这个团队"是两件事，下一步也不同。
   */
  it('查无此团时给 null，不冒充一份空团章', async () => {
    await withHost(async (host) => {
      await provisionModel(host);
      await openWorkspace(host);

      const missing = resultOf(
        await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 1,
          method: 'team.read',
          params: { workspaceId: 'w1', name: '查无此团' },
        }),
      );

      expect(missing.body).toBeNull();
    });
  });
});
